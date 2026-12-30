'use strict';
/* 7z 域行为测试：密码参数转义与命令脱敏、压缩参数校验/不覆盖/分卷/编码开关、目录列表解析与失败提示、引擎状态。 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { t, done } = require('./lib/harness');
const register = require('../ipc/seven-zip');
const CH = require('../lib/channels').CHANNELS;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-seven-'));
process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch (e) {} });

function makeCtx(runCmd) {
  const handlers = new Map();
  const calls = [];
  const ctx = {
    handle(ch, fn) { handlers.set(ch, fn); },
    runCmd: async (bin, args, opts) => {
      calls.push({ bin, args, opts });
      return runCmd ? runCmd(bin, args, opts) : { code: 0, stdout: '', stderr: '' };
    },
  };
  const api = register(ctx);
  return { handlers, calls, api };
}

t('7Z1 密码参数：空密码用裸 -p；含引号密码双写转义；反向导出函数可用', () => {
  const { api } = makeCtx();
  assert.strictEqual(api.sevenPwdArg(''), '-p');
  assert.strictEqual(api.sevenPwdArg(null), '-p');
  assert.strictEqual(api.sevenPwdArg('abc'), '-pabc');
  assert.strictEqual(api.sevenPwdArg('a"b'), '-pa""b');
  assert.strictEqual(typeof api.findSevenFull, 'function');
});

t('7Z2 STATUS 暴露内置/系统引擎；COMPRESS 校验输入、扩展名、不覆盖与非法分卷', async () => {
  const { handlers, api } = makeCtx();
  const st = handlers.get(CH.SEVEN.STATUS)();
  assert.ok('za' in st && 'full' in st);
  assert.ok(api.sevenZa || st.full === null, '依赖 7zip-bin 时应能定位到内置 7za');
  const compress = handlers.get(CH.SEVEN.COMPRESS);
  await assert.rejects(() => compress(null, { files: [], out: path.join(root, 'x.7z') }), /请选择要压缩的文件/);
  await assert.rejects(() => compress(null, { files: ['a', 3], out: path.join(root, 'x.7z') }), /非法项/);
  await assert.rejects(() => compress(null, { files: ['a'], out: '  ' }), /缺少输出路径/);
  const existing = path.join(root, 'exists.7z'); fs.writeFileSync(existing, 'old');
  await assert.rejects(() => compress(null, { files: [existing], out: existing }), /输出文件已存在/);
  await assert.rejects(() => compress(null, { files: [existing], out: path.join(root, 'v.7z'), volumeMB: -3 }), /分卷大小无效/);
  await assert.rejects(() => compress(null, { files: [existing], out: path.join(root, 'v2.7z'), volumeMB: 'abc' }), /分卷大小无效/);
  await assert.rejects(() => compress(null, { files: [existing], out: path.join(root, 'v3.7z'), volumeMB: Infinity }), /分卷大小无效/);
});

t('7Z3 COMPRESS 自动补 .7z、附加密码与加密头、分卷参数与文件列表，返回结果路径', async () => {
  const { handlers, calls } = makeCtx(async (_bin, args) => {
    const out = args.find((x) => x.endsWith('.7z'));
    if (args.includes('-v10m')) fs.writeFileSync(out + '.001', 'split');
    return { code: 0, stdout: '', stderr: '' };
  });
  const compress = handlers.get(CH.SEVEN.COMPRESS);
  const f1 = path.join(root, 'one.txt'); fs.writeFileSync(f1, '1');
  const out = path.join(root, 'pack');
  const r = await compress(null, { files: [f1], out, password: 'p"w', volumeMB: 10 });
  assert.strictEqual(r.out, out + '.7z.001');
  assert.strictEqual(r.size, 5);
  const a = calls[0].args;
  assert.strictEqual(a[0], 'a');
  assert.ok(a.includes('-pp""w'));
  assert.ok(a.includes('-mhe=on'));
  assert.ok(a.includes('-v10m'));
  assert.ok(a.includes(out + '.7z'));
  assert.strictEqual(a[a.length - 1], f1);
});

t('7Z4 COMPRESS 无密码不加加密参数与 -p；非零退出报错取末两行；异常消息中的密码必须脱敏且保留错误码', async () => {
  const { handlers, calls } = makeCtx(async (_bin, args) => {
    if (args.some((x) => String(x).includes('bad'))) return { code: 2, stdout: 'line1\nline2\nline3', stderr: '' };
    return { code: 0 };
  });
  const compress = handlers.get(CH.SEVEN.COMPRESS);
  const okOut = path.join(root, 'plain');
  await compress(null, { files: ['a.txt'], out: okOut });
  assert.ok(!calls[0].args.some((x) => x.startsWith('-p') || x.startsWith('-mhe')));
  assert.ok(calls[0].args.includes(okOut + '.7z'));

  const bad = path.join(root, 'bad');
  await assert.rejects(() => compress(null, { files: ['a.txt'], out: bad }), /压缩失败：/);

  const { handlers: h2 } = makeCtx(async () => { throw Object.assign(new Error('spawn failed: ... -pTopSecret path'), { code: 'CMD_TIMEOUT' }); });
  await assert.rejects(() => h2.get(CH.SEVEN.COMPRESS)(null, { files: ['a.txt'], out: path.join(root, 'leak'), password: 'TopSecret' }),
    (e) => e.code === 'CMD_TIMEOUT' && !e.message.includes('TopSecret') && e.message.includes('***'));
});

t('7Z5 LIST 解析 -slt 输出的多行条目、统计 total；非零退出取末两行；透传密码参数', async () => {
  const stdout = 'Path = dir\\a.txt\nSize = 12\nAttributes = A\nPath = dir\\b.txt\nSize = 0\nAttributes = A\n';
  const { handlers, calls } = makeCtx(async () => ({ code: 0, stdout, stderr: '' }));
  const list = handlers.get(CH.SEVEN.LIST);
  const r = await list(null, { archive: 'C:\\x.zip', password: 'k' });
  assert.deepStrictEqual(r.entries, [
    { path: 'dir\\a.txt', size: 12, attr: 'A' },
    { path: 'dir\\b.txt', size: 0, attr: 'A' },
  ]);
  assert.strictEqual(r.total, 2);
  assert.ok(calls[0].args.includes('-pk'));
  assert.strictEqual(calls[0].args[calls[0].args.length - 1], 'C:\\x.zip');

  const { handlers: h2 } = makeCtx(async () => ({ code: 1, stdout: 'ignored', stderr: 'first\nwrong password\n' }));
  await assert.rejects(() => h2.get(CH.SEVEN.LIST)(null, { archive: 'x.zip', password: 'bad' }), /读取压缩包失败：.*wrong password/);
});

t('7Z6 COMPRESS 分卷同名文件预检拒绝；失败/超时会清掉本次生成的半成品归档与分卷', async () => {
  const { handlers } = makeCtx(async (_bin, args) => {
    const out = args.find((x) => x.endsWith('.7z'));
    if (args.includes('-v5m')) {
      fs.writeFileSync(out + '.001', 'part1');
      fs.writeFileSync(out + '.002', 'part2');
      return { code: 2, stdout: '', stderr: 'disk full' };
    }
    if (args.some((x) => String(x).includes('timeout-pack'))) {
      fs.writeFileSync(out, 'half');
      throw Object.assign(new Error('cmd timeout'), { code: 'CMD_TIMEOUT' });
    }
    return { code: 0, stdout: '', stderr: '' };
  });
  const compress = handlers.get(CH.SEVEN.COMPRESS);
  const f = path.join(root, 'seven6.txt'); fs.writeFileSync(f, 'x');

  const pre = path.join(root, 'seven6-existing');
  fs.writeFileSync(pre + '.7z.001', 'old-part');
  await assert.rejects(() => compress(null, { files: [f], out: pre, volumeMB: 5 }), /分卷文件已存在/);

  const bad = path.join(root, 'seven6-bad');
  await assert.rejects(() => compress(null, { files: [f], out: bad, volumeMB: 5 }), /压缩失败：disk full/);
  assert.strictEqual(fs.existsSync(bad + '.7z'), false);
  assert.strictEqual(fs.existsSync(bad + '.7z.001'), false);
  assert.strictEqual(fs.existsSync(bad + '.7z.002'), false);

  const tout = path.join(root, 'timeout-pack');
  await assert.rejects(() => compress(null, { files: [f], out: tout }), (e) => e.code === 'CMD_TIMEOUT');
  assert.strictEqual(fs.existsSync(tout + '.7z'), false, '超时失败后不能留下半成品归档');
});

done();
