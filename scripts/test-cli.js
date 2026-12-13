'use strict';
/* CLI 的行为测试。
 *
 * ============ 锁的是什么 ============
 * CLI 的价值是「能在脚本里可靠调用」，所以测试重点不是"命令存在"，
 * 而是**输出可解析、失败能区分、不启动 Electron**：
 *   · 正常命令 → stdout 有内容、exit 0
 *   · 参数错/文件不存在 → stderr 有说明、exit 非 0（脚本能据 exit code 判断）
 *   · 未知命令 → 给出相近建议（用户不必翻帮助）
 *
 * 【为什么用子进程跑而不是直接 require】要验证的就是"独立进程能不能跑通"。
 * 直接调 main() 测不到 require Electron 之类的启动期问题。
 */
const assert = require('assert');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'cli', 'hehe-cli.js');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

/** 跑 CLI，返回 { code, out, err } */
function run(args) {
  try {
    const out = execFileSync(process.execPath, [CLI].concat(args), {
      encoding: 'utf8', timeout: 30000, cwd: ROOT,
    });
    return { code: 0, out, err: '' };
  } catch (e) {
    return { code: e.status || 1, out: String(e.stdout || ''), err: String(e.stderr || '') };
  }
}

/* ---- 1. 基本可用性 ---- */
t('CL1 --help 有内容且 exit 0', () => {
  const r = run(['--help']);
  assert.strictEqual(r.code, 0, 'help 应 exit 0');
  assert.ok(r.out.length > 200, '帮助太短');
  assert.ok(r.out.includes('mojibake'), '帮助里没列出命令');
});

t('CL2 不带参数等同 help', () => {
  const r = run([]);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('用法'), '没打印用法');
});

/* ---- 2. expr ---- */
t('CL3 expr 能算表达式', () => {
  const r = run(['expr', '2*(3+4)']);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.out.trim(), '14');
});

t('CL4 expr 支持函数与优先级', () => {
  const r = run(['expr', 'sqrt(16)+2^3']);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.out.trim(), '12', '实际：' + r.out.trim());
});

t('CL5 expr 非法表达式：stderr 有说明、exit 非 0', () => {
  /* 锁的是：算不出来也 exit 0 —— 脚本会把空输出当成结果。 */
  const r = run(['expr', '2+*']);
  assert.notStrictEqual(r.code, 0, '非法表达式应 exit 非 0');
  assert.ok(r.err.length > 0, 'stderr 为空');
});

/* ---- 3. base64 ---- */
t('CL6 base64 enc 输出可被标准库解回', () => {
  const r = run(['base64', 'enc', '你好']);
  assert.strictEqual(r.code, 0);
  const b64 = r.out.trim();
  assert.strictEqual(Buffer.from(b64, 'base64').toString('utf8'), '你好');
});

t('CL7 base64 dec 能还原中文', () => {
  const b64 = Buffer.from('你好世界', 'utf8').toString('base64');
  const r = run(['base64', 'dec', b64]);
  assert.strictEqual(r.code, 0);
  assert.strictEqual(r.out.trim(), '你好世界');
});

t('CL8 base64 dec 非法输入：报错而不是输出乱码', () => {
  /* 锁的是：静默输出乱码 —— 用户以为解码成功，拿去用才发现是垃圾。 */
  const r = run(['base64', 'dec', '这不是base64!!!']);
  assert.notStrictEqual(r.code, 0, '非法 base64 应 exit 非 0');
  assert.ok(/Base64/.test(r.err), '错误信息没说明是 Base64 问题');
});

t('CL9 base64 缺参数时给出用法', () => {
  const r = run(['base64']);
  assert.notStrictEqual(r.code, 0);
  assert.ok(/用法/.test(r.err), '没有用法提示');
});

/* ---- 4. hash ---- */
t('CL10 hash 输出三种算法且与 node crypto 一致', () => {
  const crypto = require('crypto');
  const fs = require('fs');
  const p = path.join(ROOT, 'package.json');
  const buf = fs.readFileSync(p);
  const r = run(['hash', p]);
  assert.strictEqual(r.code, 0);
  /* 锁的是：CLI 的哈希与 node crypto 不一致 —— 用户拿 CLI 算的哈希
   * 去校验下载文件会对不上，而这种不一致极难排查。 */
  assert.ok(r.out.includes(crypto.createHash('sha256').update(buf).digest('hex')), 'sha256 不对');
  assert.ok(r.out.includes(crypto.createHash('md5').update(buf).digest('hex')), 'md5 不对');
});

t('CL11 hash 文件不存在：exit 非 0 且说明找不到', () => {
  const r = run(['hash', path.join(ROOT, 'no-such-file-xyz.txt')]);
  assert.notStrictEqual(r.code, 0);
  assert.ok(/找不到文件/.test(r.err), '没说明找不到文件');
});

/* ---- 5. job（与 GUI 的分级同源） ---- */
t('CL12 job 输出的档位与 lib/job-queue 一致', () => {
  /* 锁的是：CLI 自己另写一套判据 —— GUI 说续跑、CLI 说停止，两边分叉。 */
  const Q = require(path.join(ROOT, 'lib', 'job-queue.js'));
  for (const id of ['prs1', 'bak2', 'ping3']) {
    const r = run(['job', id]);
    assert.strictEqual(r.code, 0, id + ' 退出码非 0');
    assert.ok(r.out.includes(Q.tierOf(id)), id + ' 的档位与 job-queue 不一致');
    const expect = Q.continuesOnLeave(id) ? '继续跑' : '停止';
    assert.ok(r.out.includes(expect), id + ' 的离页行为不一致');
  }
});

t('CL12b job 最长前缀匹配：dlg123 不会被 dl 吃掉', () => {
  /* 锁的是：JOB_PREFIXES 里 `dl`（FFmpeg 安装包下载）是 `dlg`（通用下载器）
   * 的真前缀且声明在前。用 Object.keys 的声明顺序 find，`dlg123` 会先命中
   * `dl`，把「通用下载器」的任务报成「FFmpeg 安装包下载」。改成按前缀长度
   * 降序排序后才对。 */
  const r = run(['job', 'dlg123']);
  assert.strictEqual(r.code, 0);
  assert.ok(/前缀：dlg/.test(r.out), 'dlg123 的前缀应是 dlg：' + r.out);
  assert.ok(!/前缀：dl\b/.test(r.out), '不应被短前缀 dl 命中：' + r.out);
});

/* ---- 6. csv ---- */
t('CL13 csv 能解析带引号与逗号的字段', () => {
  const fs = require('fs');
  const p = path.join(ROOT, '.tmp-cli-csv-' + Date.now() + '.csv');
  /* 第二个字段里有逗号、第三个有转义的引号 */
  fs.writeFileSync(p, 'a,b\n1,"x,y"\n2,"he said ""hi"""\n', 'utf8');
  try {
    const r = run(['csv', p]);
    assert.strictEqual(r.code, 0);
    const data = JSON.parse(r.out);
    assert.strictEqual(data.length, 2, '行数不对');
    assert.strictEqual(data[0].b, 'x,y', '带逗号的字段没解析对');
    assert.strictEqual(data[1].b, 'he said "hi"', '转义引号没解析对');
  } finally {
    try { fs.unlinkSync(p); } catch (e) {}
  }
});

/* ---- 7. 未知命令 ---- */
t('CL14 未知命令给出相近建议', () => {
  /* 锁的是：只说"未知命令"—— 用户还得去翻帮助才知道该用哪个。 */
  const r = run(['exprr', '1+1']);
  assert.notStrictEqual(r.code, 0);
  assert.ok(/你是不是想用/.test(r.err), '没有给出相近命令建议');
  assert.ok(/expr/.test(r.err), '建议里没有 expr');
});

/* ---- 8. 不依赖 Electron ---- */
t('CL15 CLI 能在纯 node 下跑（不 require electron）', () => {
  /* 锁的是：CLI 间接把 Electron 拉进来 —— 在没有图形环境的 CI/服务器上
   * 直接崩，而这正是 CLI 要解决的问题场景。 */
  const fs = require('fs');
  const src = fs.readFileSync(CLI, 'utf8');
  /* 锁的是：CLI 直接 require Electron —— 无图形环境（CI/服务器）上直接崩，
   * 而那正是 CLI 要解决的场景。 */
  assert.ok(!/require\(['"]electron['"]\)/.test(src), 'CLI 直接 require 了 electron');
  const r = run(['expr', '1+1']);
  assert.strictEqual(r.code, 0, 'CLI 跑不起来');
  /* 锁的是：跑起来但 stderr 里冒出 electron 错误 —— 说明还是被拉进来了。 */
  assert.ok(!/electron/i.test(r.err), 'stderr 里出现了 electron 相关错误');
});

/* ---- 9. csv 的输入守卫 ---- */
t('CL16 csv 传目录：给中文说明，而不是甩一段 EISDIR 堆栈', () => {
  /* 锁的是：readFileSync 对目录抛 EISDIR，CLI 会把整段 Node 堆栈打给用户。
   * 同一个文件里的 cmdHash 早就单独判过目录，csv 漏了这一条。 */
  const r = run(['csv', ROOT]);
  assert.notStrictEqual(r.code, 0);
  assert.ok(/文件夹/.test(r.err), '没有说明这是一个文件夹');
  assert.ok(!/EISDIR|at Object\.|node:internal/.test(r.err), '仍然把 Node 堆栈打印出来了');
});

t('CL17 csv 超过上限：说清多大、上限多少，而不是把进程 OOM 掉', () => {
  /* 锁的是：CSV 解析必须整段读进内存（字段里可以带换行，不能逐行流式切），
   * 几百 MB 会把 CLI 直接 OOM，用户什么提示都看不到。用 truncate 造稀疏
   * 文件，不真写 65 MB。 */
  const fs = require('fs');
  const p = path.join(ROOT, '.tmp-cli-csv-big-' + Date.now() + '.csv');
  fs.writeFileSync(p, 'a,b\n', 'utf8');
  fs.truncateSync(p, 65 * 1024 * 1024);
  try {
    const r = run(['csv', p]);
    assert.notStrictEqual(r.code, 0);
    assert.ok(/文件太大/.test(r.err), '没有说明文件太大');
    assert.ok(/64 MB/.test(r.err), '没有说明上限是多少');
  } finally {
    try { fs.unlinkSync(p); } catch (e) {}
  }
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
