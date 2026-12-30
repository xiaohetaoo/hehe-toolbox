'use strict';
/* 内容搜索的流式管线（ipc/content-search.js）行为测试。
 *
 * 这一轮把「逐文件串行 readFile」改成了「批内并发读、按遍历顺序串行匹配」，
 * 所以测试要钉住的不只是"能搜到"，而是并发之后**没有变的东西**：
 *   · 命中顺序与遍历顺序一致（并发完成顺序是乱的，回传必须按 walk 顺序）；
 *   · 行号、行文本、命中上限的截断位置不变；
 *   · walked / scanned 的计数口径不变（二进制与读失败都不算 scanned）；
 *   · GBK 回退仍在（UTF-8 解出 U+FFFD 才回退，不是无条件按 GBK 解）；
 *   · 正则模式的分批仍按文件顺序出结果。
 */
const assert = require('assert');
const { t, done } = require('./lib/harness');
const CH = require('../lib/channels').CHANNELS;

/* 最小依赖装配：只替换 IPC 注册、目录遍历与文件读取，
 * 其余（搜索行映射、正则 worker 协议）用真实现或等价的桩。 */
function build(opts) {
  const handlers = new Map();
  const messages = [];
  const jobs = new Map();
  let seq = 0;
  require('../ipc/content-search')({
    handle: (ch, fn) => handlers.set(ch, fn),
    jobs,
    send: (ch, payload) => { messages.push(JSON.parse(payload.data)); },
    nextJobSeq: () => ++seq,
    setLatestCancelable: () => {},
    walkDir: opts.walkDir,
    fsp: { readFile: opts.readFile },
    RegexWorker: {
      runMany: async (pattern, flags, texts) => {
        const re = new RegExp(pattern, flags);
        return {
          timedOutAt: null,
          results: texts.map((text) => {
            const matches = [];
            let m; re.lastIndex = 0;
            while ((m = re.exec(text)) && matches.length < 500) { matches.push({ i: m.index }); if (!m[0]) re.lastIndex++; }
            return { ok: true, matches };
          }),
        };
      },
    },
    searchLines: require('../lib/search-lines'),
  });
  return { handler: handlers.get(CH.CONTENT.SEARCH), messages, jobs };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const walkOf = (items) => async (root, o, cb) => { for (const it of items) { await cb(it); } };
async function waitDone(messages) {
  for (let i = 0; i < 300; i++) {
    const d = messages.find((m) => m.done);
    if (d) return d;
    await sleep(5);
  }
  throw new Error('等不到 done 消息');
}
const run = async (opts, params) => {
  const ctx = build(opts);
  ctx.handler({}, Object.assign({ root: 'R', q: 'needle', useRegex: false, ci: false, exts: '', limit: 100 }, params));
  return { done: await waitDone(ctx.messages), messages: ctx.messages };
};
const textFile = (name, body) => ({ type: 'file', path: 'R/' + name, size: Buffer.byteLength(body) });
const body = (n) => 'head\nneedle ' + n + '\ntail';

t('CS1 批内并发读：同时在读的文件数 > 1，且顺序仍按遍历顺序', async () => {
  const files = [];
  for (let i = 0; i < 12; i++) files.push(textFile('f' + i + '.txt', body(i)));
  let inflight = 0, peak = 0;
  const readFile = async (p) => {
    inflight++; peak = Math.max(peak, inflight);
    await sleep(15);
    inflight--;
    const i = Number(p.replace(/^R\/f(\d+)\.txt$/, '$1'));
    return Buffer.from(body(i), 'utf8');
  };
  const { done: d, messages } = await run({ walkDir: walkOf(files), readFile });
  const rows = messages.flatMap((m) => m.rows || []);
  assert.ok(peak > 1, '读取仍是串行的（peak=' + peak + '）');
  assert.strictEqual(d.matched, 12, '命中数不对：' + d.matched);
  assert.strictEqual(d.scanned, 12, 'scanned 应等于全部文本文件数');
  assert.deepStrictEqual(rows.map((r) => r.path), files.map((f) => f.path), '命中顺序必须与遍历顺序一致');
  assert.deepStrictEqual(rows.map((r) => r.line), files.map(() => 2), '行号应为第 2 行');
});

t('CS2 二进制跳过、读失败跳过，都不计入 scanned', async () => {
  const files = [
    textFile('bin.dat', 'x'), textFile('ok.txt', body(1)), textFile('bad.txt', body(2)), textFile('ok2.txt', body(3)),
  ];
  const readFile = async (p) => {
    if (p.endsWith('bin.dat')) return Buffer.from([1, 2, 0, 4]);
    if (p.endsWith('bad.txt')) throw new Error('EACCES');
    return Buffer.from(body(p.includes('ok2') ? 3 : 1), 'utf8');
  };
  const { done: d, messages } = await run({ walkDir: walkOf(files), readFile });
  const rows = messages.flatMap((m) => m.rows || []);
  assert.strictEqual(d.walked, 4, 'walked 应统计走过的全部文件');
  assert.strictEqual(d.scanned, 2, '二进制与读失败不应计入 scanned');
  assert.strictEqual(d.matched, 2);
  assert.deepStrictEqual(rows.map((r) => r.path), ['R/ok.txt', 'R/ok2.txt']);
});

t('CS3 GBK 回退：UTF-8 解出替换字符才按 GBK 重解', async () => {
  /* 「关键词」的 GBK 字节，按 UTF-8 解会得到 U+FFFD */
  const gbk = Buffer.from([0xB9, 0xD8, 0xBC, 0xFC, 0xB4, 0xCA]);
  const files = [{ type: 'file', path: 'R/gbk.txt', size: gbk.length }];
  const { done: d, messages } = await run(
    { walkDir: walkOf(files), readFile: async () => gbk },
    { q: '关键词' }
  );
  const rows = messages.flatMap((m) => m.rows || []);
  assert.strictEqual(d.matched, 1, 'GBK 文件没命中');
  assert.strictEqual(rows[0].text, '关键词', '回退后应得到正确中文');
});

t('CS4 命中上限截断：early 停止且不再多报', async () => {
  const files = [];
  for (let i = 0; i < 9; i++) files.push(textFile('c' + i + '.txt', body(i)));
  const readFile = async (p) => Buffer.from(body(Number(p.match(/c(\d+)/)[1])), 'utf8');
  const { done: d, messages } = await run({ walkDir: walkOf(files), readFile }, { limit: 2 });
  const rows = messages.flatMap((m) => m.rows || []);
  assert.strictEqual(d.matched, 2, '命中数应被 limit 夹住');
  assert.strictEqual(rows.length, 2, '回传行数应等于命中数');
  assert.deepStrictEqual(rows.map((r) => r.path), ['R/c0.txt', 'R/c1.txt'], '截断应发生在遍历顺序前两个');
});

t('CS5 正则模式：分批交给 worker 后仍按文件顺序出结果', async () => {
  const files = [];
  for (let i = 0; i < 5; i++) files.push(textFile('r' + i + '.txt', 'a1\nneedle x\nb\nneedle y'));
  const readFile = async () => Buffer.from('a1\nneedle x\nb\nneedle y', 'utf8');
  const { done: d, messages } = await run({ walkDir: walkOf(files), readFile }, { useRegex: true, q: 'needle' });
  const rows = messages.flatMap((m) => m.rows || []);
  assert.strictEqual(d.matched, 10, '5 个文件各 2 行命中，应为 10');
  assert.deepStrictEqual(rows.map((r) => r.path + '#' + r.line), [
    'R/r0.txt#2', 'R/r0.txt#4', 'R/r1.txt#2', 'R/r1.txt#4', 'R/r2.txt#2',
    'R/r2.txt#4', 'R/r3.txt#2', 'R/r3.txt#4', 'R/r4.txt#2', 'R/r4.txt#4',
  ], '正则模式的顺序/行号不对');
});

t('CS6 扩展名过滤：只匹配指定后缀，过滤掉的不读也不计数', async () => {
  const files = [textFile('a.txt', body(1)), textFile('b.md', body(2)), textFile('c.js', body(3))];
  let reads = 0;
  const readFile = async (p) => { reads++; return Buffer.from(body(1), 'utf8'); };
  const { done: d } = await run({ walkDir: walkOf(files), readFile }, { exts: 'txt, md' });
  assert.strictEqual(reads, 2, '只应读取 .txt/.md');
  assert.strictEqual(d.scanned, 2);
  assert.strictEqual(d.walked, 3);
});

t('CS7 walkDir 根目录读取失败时回传 done.error 并清理任务', async () => {
  const ctx = build({
    walkDir: async () => { throw new Error('ENOENT: 根目录不存在'); },
    readFile: async () => Buffer.from(''),
  });
  ctx.handler({}, { root: 'R', q: 'needle', useRegex: false, ci: false, exts: '', limit: 100 });
  const done = await waitDone(ctx.messages);
  assert.ok(/ENOENT|根目录不存在/.test(String(done.error || '')), '应把根目录错误回传给界面：' + JSON.stringify(done));
  assert.strictEqual(ctx.jobs.size, 0, '出错后任务必须从 jobs 清理');
});

done();