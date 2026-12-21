'use strict';
/* 安全纯函数的确定性属性/模糊测试。
 *
 * 固定种子的伪随机生成器保证每次运行输入一致、失败可复现；
 * 这里只断言安全不变量，不复刻已有单元测试的具体样例。
 * 输入包含控制字符、路径分隔符、Windows 保留设备名、Unicode 双向控制符、
 * 公式触发前缀与畸形 netstat 行，用于找出边界组合导致的绕过或崩溃。
 */
const assert = require('assert');
const path = require('path');
const os = require('os');
const { t, done } = require('./lib/harness');
const guard = require('../lib/archive-guard');
const pathGuard = require('../lib/path-guard');
const safeName = require('../lib/safe-name');
const csv = require('../lib/csv-table');
const netParse = require('../lib/net-parse');

const ITERATIONS = 800;
const TEXT_CHARS = [
  'a', 'b', 'c', 'A', 'Z', '0', '9', ' ', '.', '-', '_',
  '/', '\\', ':', '*', '?', '"', '<', '>', '|', '%', '\t', '\r', '\n',
  '中', '文', '😀', '\u202E', '\u200B', '\uFEFF', '\x00', '\x1f', '\x7f'
];
const SAFE_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';

/* xorshift32：状态与输出都固定，不依赖 Math.random。 */
function makeRng(seed) {
  let x = seed >>> 0 || 0x9E3779B9;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 0x100000000;
  };
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function randomText(rng, maxLen) {
  const len = Math.floor(rng() * (maxLen + 1));
  let out = '';
  for (let i = 0; i < len; i++) out += pick(rng, TEXT_CHARS);
  return out;
}

function randomSafeSegment(rng) {
  const len = 1 + Math.floor(rng() * 8);
  let out = '';
  for (let i = 0; i < len; i++) out += SAFE_CHARS[Math.floor(rng() * SAFE_CHARS.length)];
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(out)) out = '_' + out;
  return out;
}

function codedError(fn) {
  try { fn(); return null; }
  catch (e) { return e && e.code ? String(e.code) : 'NO_CODE'; }
}

t('PF1 archive-guard：随机穿越/绝对/UNC/ADS 条目一律被拒', () => {
  const rng = makeRng(0xA11CE);
  const prefixes = ['../', '..\\', '/', '\\\\server\\share\\', 'C:/', 'C:\\'];
  const badCodes = new Set(['PATH_TRAVERSAL', 'ABS_PATH', 'UNC_PATH', 'ADS', 'DEVICE_NAME',
    'TRAILING_DOT', 'ILLEGAL_CHAR', 'TOO_DEEP', 'CASE_CONFLICT', 'FILE_DIR_CONFLICT']);
  let rejected = 0;
  for (let i = 0; i < ITERATIONS; i++) {
    let name;
    const mode = i % 5;
    if (mode === 0) name = prefixes[Math.floor(rng() * prefixes.length)] + randomSafeSegment(rng) + '/' + randomSafeSegment(rng) + '.txt';
    else if (mode === 1) name = randomSafeSegment(rng) + '/../' + randomSafeSegment(rng);
    else if (mode === 2) name = randomSafeSegment(rng) + '.txt:stream' + Math.floor(rng() * 10);
    else if (mode === 3) name = pick(rng, ['CON', 'nul', 'COM1', 'lpt9']) + (rng() < 0.5 ? '.txt' : '');
    else name = randomSafeSegment(rng) + pick(rng, ['.', ' ']);
    const code = codedError(() => guard.inspectEntries([{ name, size: 1 }]));
    assert.ok(code && badCodes.has(code), '危险条目应被拒：' + JSON.stringify(name) + ' -> ' + code);
    rejected++;
  }
  assert.strictEqual(rejected, ITERATIONS);
});

t('PF2 archive-guard：任意畸形条目要么拒，要么归一化为安全相对路径', () => {
  const rng = makeRng(0xBEEF);
  for (let i = 0; i < ITERATIONS; i++) {
    const raw = rng() < 0.25
      ? Array.from({ length: 1 + Math.floor(rng() * 4) }, () => randomSafeSegment(rng)).join('/')
      : randomText(rng, 28);
    let result;
    try {
      result = guard.inspectEntries([{ name: raw, size: 1 }]);
    } catch (e) {
      assert.ok(e && typeof e.code === 'string' && e.code.length > 0, '拒绝必须带错误码：' + JSON.stringify(raw));
      continue;
    }
    assert.strictEqual(result.ok, true);
    for (const entry of result.entries) {
      const n = entry.name;
      assert.ok(n && !n.startsWith('/') && !/^[a-zA-Z]:/.test(n), '不得归一化成绝对路径：' + JSON.stringify(n));
      assert.ok(!n.split('/').includes('..'), '不得保留 .. 段：' + JSON.stringify(n));
      assert.ok(!n.includes(':'), '不得保留 ADS 冒号：' + JSON.stringify(n));
      for (const seg of n.split('/')) {
        assert.ok(!/[. ]$/.test(seg), '不得以点/空格结尾：' + JSON.stringify(seg));
        assert.ok(!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(seg.split('.')[0]), '不得含设备名：' + JSON.stringify(seg));
        assert.ok(!/[<>"|?*\x00-\x1f]/.test(seg), '不得含非法字符：' + JSON.stringify(seg));
      }
    }
    assert.ok(result.entries.length <= 1, '单个条目最多产生一条结果');
    assert.strictEqual(result.totalBytes, result.entries.length);
  }
});

t('PF3 archive-guard.resolveTarget：随机条目要么抛错，要么始终落在目标根目录内', () => {
  const rng = makeRng(0xCAFE);
  const root = path.resolve(os.tmpdir(), 'hehe-prop-root');
  let accepted = 0;
  for (let i = 0; i < ITERATIONS; i++) {
    const name = randomText(rng, 36);
    try {
      const target = guard.resolveTarget(root, name);
      const rel = path.relative(root, target);
      assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel), '逃出根目录：' + JSON.stringify(name) + ' -> ' + target);
      accepted++;
    } catch (e) {
      assert.ok(e && typeof e.code === 'string', '拒绝必须带错误码：' + JSON.stringify(name));
    }
  }
  assert.ok(accepted >= 0 && accepted <= ITERATIONS);
});

t('PF4 path-guard：随机文件名与相对路径的拒绝/归一化不变量', () => {
  const rng = makeRng(0xD00D);
  const root = path.resolve(os.tmpdir(), 'hehe-prop-path');
  for (let i = 0; i < ITERATIONS; i++) {
    const raw = randomText(rng, 24);
    const hasSlash = /[\\/]/.test(raw);
    const hasColon = raw.includes(':');
    const verdict = pathGuard.checkFileName(raw);
    if (hasSlash || hasColon) assert.ok(verdict, '含分隔符/冒号的文件名必须被拒：' + JSON.stringify(raw));
    if (!verdict) {
      assert.ok(raw && raw !== '.' && raw !== '..');
      assert.ok(!/[\\/]/.test(raw) && !raw.includes(':'));
      assert.ok(!/[. ]$/.test(raw));
    }

    const safeRel = [randomSafeSegment(rng), randomSafeSegment(rng), randomSafeSegment(rng)].join('/');
    const out = pathGuard.resolveInside(root, safeRel);
    const rel = path.relative(root, out);
    assert.ok(rel && !rel.startsWith('..') && !path.isAbsolute(rel), 'resolveInside 逃出根目录：' + safeRel);

    const escape = (rng() < 0.5 ? '../' : 'a/../../') + randomSafeSegment(rng);
    let resolved = null;
    try { resolved = pathGuard.resolveInside(root, escape); } catch (e) { assert.ok(e); }
    if (resolved) {
      const rel2 = path.relative(root, resolved);
      assert.ok(rel2 && !rel2.startsWith('..') && !path.isAbsolute(rel2), '穿越未被拦住：' + escape + ' -> ' + resolved);
    }
  }
});

t('PF5 safe-name：任意标题/URL 产物都是单段安全文件名且长度受限', () => {
  const rng = makeRng(0xF00D);
  const illegal = /[\x00-\x1f\x7f<>:"|?*\\/]/;
  const invisible = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u2028\u2029]/;
  const device = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
  const check = (name, max) => {
    assert.ok(typeof name === 'string' && name.length > 0, '文件名不能为空');
    assert.ok(name.length <= max, '文件名超长：' + name.length + ' > ' + max);
    assert.ok(!illegal.test(name), '含 Windows 非法字符：' + JSON.stringify(name));
    assert.ok(!invisible.test(name), '含不可见控制字符：' + JSON.stringify(name));
    assert.ok(!/[. ]$/.test(name), '以点/空格结尾：' + JSON.stringify(name));
    assert.ok(!name.includes('/') && !name.includes('\\'), '含路径分隔符：' + JSON.stringify(name));
    assert.ok(!device.test(name.split('.')[0]), '是 Windows 设备名：' + JSON.stringify(name));
  };
  for (let i = 0; i < ITERATIONS; i++) {
    const raw = randomText(rng, 260);
    check(safeName.fromTitle(raw), 120);
    const url = 'https://example.test/' + encodeURIComponent(raw) + '?x=' + encodeURIComponent(randomText(rng, 16));
    check(safeName.fromUrl(url), safeName.MAX_LEN);
    check(safeName.fromUrl('https://example.test/%E0%A4%A/' + raw), safeName.MAX_LEN);
  }
});

t('PF6 csv-table：任意单元格格式化和公式注入中和可往返', () => {
  const rng = makeRng(0x1234);
  for (let i = 0; i < ITERATIONS; i++) {
    let original = randomText(rng, 40);
    if (rng() < 0.35) original = pick(rng, ['=', '+', '-', '@', ' =', '\t', '\r']) + original;
    const neutral = csv.neutralizeFormula(original);
    const shouldNeutralize = /^[\s]*[=+\-@]|^[\t\r]/.test(original);
    assert.strictEqual(neutral, shouldNeutralize ? "'" + original : original);
    const escaped = csv.escapeCell(original, ',');
    const back = csv.parseRows(escaped, ',');
    if (escaped === '') {
      assert.deepStrictEqual(back, [], '空单元格文本按既有约定解析为空表');
    } else {
      assert.strictEqual(back.length, 1, '单单元格应解析为一行：' + JSON.stringify(escaped));
      assert.strictEqual(back[0].length, 1, '单单元格应解析为一列：' + JSON.stringify(escaped));
      assert.strictEqual(back[0][0], neutral, '格式化往返不一致：' + JSON.stringify(original));
    }
    const noGuard = csv.escapeCell(original, ',', { formulaGuard: false });
    const rawBack = csv.parseRows(noGuard, ',');
    if (noGuard === '') {
      assert.deepStrictEqual(rawBack, []);
    } else {
      assert.strictEqual(rawBack[0][0], original, '关闭公式守卫时值应保持原样：' + JSON.stringify(original));
    }
  }
});

t('PF7 csv-table：随机重复表头不丢列且 __proto__ 是自有属性', () => {
  const rng = makeRng(0x5678);
  for (let i = 0; i < 200; i++) {
    const cols = 2 + Math.floor(rng() * 8);
    const header = [];
    for (let c = 0; c < cols; c++) {
      const r = rng();
      header.push(r < 0.2 ? '__proto__' : r < 0.4 ? 'name' : r < 0.5 ? '' : 'h' + randomSafeSegment(rng));
    }
    const row = Array.from({ length: cols }, (_, c) => 'v' + i + '_' + c);
    const detail = csv.rowsToObjectsDetailed([header, row]);
    assert.strictEqual(detail.rows.length, 1);
    const obj = detail.rows[0];
    const keys = Object.keys(obj);
    assert.strictEqual(keys.length, cols, '列数丢失：' + JSON.stringify(header));
    assert.ok(Object.prototype.hasOwnProperty.call(obj, '__proto__') || !header.includes('__proto__') || keys.some((k) => k.startsWith('__proto__(')) || keys.some((k) => k === '__proto__'));
    assert.strictEqual(Object.getPrototypeOf(obj), Object.prototype, '不得改写输出对象原型');
    keys.forEach((k, idx) => assert.strictEqual(obj[k], row[idx], '列值错位：' + k));
  }
});

t('PF8 net-parse：随机畸形文本不抛错，解析结果字段始终完整', () => {
  const rng = makeRng(0x9ABC);
  const pieces = ['TCP', 'TCPv6', 'UDP', 'UDPv6', '127.0.0.1:80', '[::]:443', '*:*', 'LISTENING',
    'ESTABLISHED', 'TIME_WAIT', '0', '42', 'abc', '', '  ', '\t', '\r\n', '活动连接', 'Proto'];
  for (let i = 0; i < ITERATIONS; i++) {
    let text = '';
    const lines = 1 + Math.floor(rng() * 5);
    for (let l = 0; l < lines; l++) {
      const n = 1 + Math.floor(rng() * 7);
      for (let k = 0; k < n; k++) text += (k ? ' ' : '') + pick(rng, pieces);
      text += '\n';
    }
    let conns;
    assert.doesNotThrow(() => { conns = netParse.parseNetstat(text); }, '畸形输入抛错：' + JSON.stringify(text));
    assert.ok(Array.isArray(conns));
    for (const c of conns) {
      assert.ok(c.proto === 'TCP' || c.proto === 'UDP', '协议异常：' + c.proto);
      assert.ok(Number.isInteger(c.pid) && c.pid >= 0, 'pid 异常：' + c.pid);
      assert.strictEqual(typeof c.localPort, 'string');
      assert.strictEqual(typeof c.remotePort, 'string');
      assert.strictEqual(typeof c.state, 'string');
      assert.strictEqual(typeof c.localHost, 'string');
      assert.strictEqual(typeof c.remoteHost, 'string');
    }
    const filtered = netParse.connectionsOf(conns, 0);
    assert.ok(Array.isArray(filtered.listening) && Array.isArray(filtered.outgoing));
    assert.strictEqual(filtered.total, filtered.listening.length + filtered.outgoing.length);
  }
});

done();