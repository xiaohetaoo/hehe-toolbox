'use strict';
const { t, done, assert, srcText } = require('./lib/harness');
const { verifyUpdateFile } = require('../lib/update-file');
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { rmDir } = require('./lib/test-fs');
const { segFromHandler } = require('./lib/seg-from-handler');

/* 【mock electron】ipc/update.js 自己加载 electron 模块取 app.getPath（本测试用 Module._load 拦截，不需要真 Electron）。
 * 这个测试跑在纯 Node 里，没有 electron 模块。用 Module._load 拦一层，
 * 只在本次进程内生效 —— 不污染其他测试，也不改被测代码。
 * 【userData 与 exe 都要可改】
 *   · userData → 拼 <userData>/update 目录并校验新文件在那里
 *   · exe      → 要被替换的那个文件，必须是 .exe 名字（模块会检查） */
const __electronMock = { userData: os.tmpdir(), exe: path.join(os.tmpdir(), 'app.exe') };
{
  const Module = require('module');
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === 'electron') {
      return {
        app: {
          getPath: (k) => {
            if (k === 'userData') return __electronMock.userData;
            if (k === 'exe') return __electronMock.exe;
            return os.tmpdir();
          },
          isPackaged: false, exit: () => {}, quit: () => {},
        },
      };
    }
    return origLoad.apply(this, arguments);
  };
}


function executable() {
  const bytes=Buffer.alloc(128); bytes.write('MZ'); bytes.writeUInt32LE(64,0x3c); bytes.write('PE\0\0',64); return bytes;
}
async function fixture(fn) { const root=fs.mkdtempSync(path.join(os.tmpdir(),'hehe-update-test-')); try{await fn(root);}finally{rmDir(root);} }
t('缺少或无效的 SHA-256 摘要一律拒绝安装',()=>fixture(async root=>{
  const file=path.join(root,'new.exe'); const bytes=executable(); fs.writeFileSync(file,bytes);
  const realHash=crypto.createHash('sha256').update(bytes).digest('hex');
  await assert.rejects(()=>verifyUpdateFile(file,{assetSize:128,assetSha256:null}),/SHA-256/);
  await assert.rejects(()=>verifyUpdateFile(file,{assetSize:128,assetSha256:''}),/SHA-256/);
  await assert.rejects(()=>verifyUpdateFile(file,{assetSize:128,assetSha256:'not-a-hash'}),/SHA-256/);
  await assert.rejects(()=>verifyUpdateFile(file,{assetSize:128}),/SHA-256/);
  const ok=await verifyUpdateFile(file,{assetSize:128,assetSha256:realHash});
  assert.strictEqual(ok.size,128); assert.strictEqual(ok.sha256,realHash);
  const emptyHash=crypto.createHash('sha256').update(Buffer.alloc(0)).digest('hex');
  fs.writeFileSync(file,''); await assert.rejects(()=>verifyUpdateFile(file,{assetSize:128,assetSha256:emptyHash}),/体积/);
  const zeroHash=crypto.createHash('sha256').update(Buffer.alloc(128)).digest('hex');
  fs.writeFileSync(file,Buffer.alloc(128)); await assert.rejects(()=>verifyUpdateFile(file,{assetSize:128,assetSha256:zeroHash}),/可执行/);
}));
t('缺失大小、错误 PE 偏移和错误摘要均拒绝',()=>fixture(async root=>{
  const file=path.join(root,'new.exe'); const bytes=executable(); fs.writeFileSync(file,bytes);
  await assert.rejects(()=>verifyUpdateFile(file,{}),/大小/);
  await assert.rejects(()=>verifyUpdateFile(file,{assetSize:128,assetSha256:'a'.repeat(64)}),/SHA-256/);
  const bad=Buffer.from(bytes); bad.writeUInt32LE(0xffffffff,0x3c); fs.writeFileSync(file,bad);
  const badHash=crypto.createHash('sha256').update(bad).digest('hex');
  await assert.rejects(()=>verifyUpdateFile(file,{assetSize:128,assetSha256:badHash}),/PE 头/);
}));
t('页面不能改写更新元数据或通过原型路径注入元数据',()=>{
  let handler; const writes=[];
  new Function('handle','CH','storeSet','broadcastUiPrefs','storeLoad','assertWritable','storeLoadFailed','storeFutureVersion','SuperDropPrefs','StoreSchema',segFromHandler(srcText('main.js',{raw:true}),'store:set')+');')(
    (ch,fn)=>{handler=fn;},require('../lib/channels').CHANNELS,(key,val)=>{writes.push([key,val]);return true;},()=>{},
    ()=>{}, ()=>{}, false, 0, require('../lib/super-drop-prefs'), require('../lib/store-schema'));
  for(const key of ['updateCache','updateCache.payload','__proto__.updateCache','constructor.prototype.updateCache']) {
    /* 错误文案随门禁统一（白名单在前，原型段直接判 STORE_KEY_FORBIDDEN），
     * 断言只看"拒绝且给的是存储键类错误"，不锁具体中文。 */
    assert.throws(()=>handler({},key,{assetSize:128}),(e)=>e.code==='STORE_MAIN_OWNED'||e.code==='STORE_KEY_FORBIDDEN');
  }
  assert.strictEqual(handler({},'settings.fontSize',16),true);
  assert.deepStrictEqual(writes,[['settings.fontSize',16]]);
});
t('真实更新预检绑定主进程元数据；校验失败不生成脚本',()=>fixture(async root=>{
  /* 【不再从源码抽函数体】updateApplyImpl 已随「检查更新」域搬到 ipc/update.js
   * 并在那里导出。从源码抽的函数一旦实现搬家就假红（这次就是）。
   * 【不能用 Proxy 兜底】register 内部会立刻用到 handle/send/storeGet 等，
   * 传空对象或 Proxy 会让真实的模块加载流程抛错。这里给一套最小可用实现。 */
  /* 【userData 与 exe 都指向 root】updateApplyImpl 用 app.getPath('userData') 拼
   * <userData>/update 并校验新文件就在那里；app.getPath('exe') 是要被替换的目标。 */
  __electronMock.userData = root;
  __electronMock.exe = path.join(root, 'current.exe');
  const update = path.join(root, 'update');
  fs.mkdirSync(update);
  const file = path.join(update, 'release.exe');
  fs.writeFileSync(file, '');
  let metadata = { assetName: 'release.exe', assetSize: 128, assetSha256: null };
  const noop = () => {};
  const ctx = {
    handle: noop,
    send: noop,
    prefsGet: (k, d) => d,
    psSingleQuote: (s) => "'" + String(s).replace(/'/g, "''") + "'",
    spawnDetached: noop,
    storeGet: (k, d) => (k === 'updateCache' ? { payload: metadata } : d),
    storeSet: noop,
    jobs: new Map(),
    crashLogDir: () => root,
    isQuittingRef: { get: () => false, set: noop },
  };
  const fn = require('../ipc/update')(ctx).updateApplyImpl;
  await assert.rejects(()=>fn({newExe:file,dryRun:true}),/SHA-256/);
  assert.strictEqual(fs.existsSync(path.join(update,'apply-update.ps1')),false);
  const exeBytes=executable(); const exeHash=crypto.createHash('sha256').update(exeBytes).digest('hex');
  fs.writeFileSync(file,exeBytes);
  metadata={...metadata,assetSha256:'f'.repeat(64)};
  await assert.rejects(()=>fn({newExe:file,expectSha256:'f'.repeat(64),dryRun:true}),/SHA-256/);
  metadata={...metadata,assetSha256:exeHash};
  /* 渲染层传入的 expectSha256 不参与信任判断：主进程元数据说了算。 */
  const result=await fn({newExe:file,expectSha256:'e'.repeat(64),dryRun:true}); assert.strictEqual(result.dryRun,true);
  // Only inspect generated text; do not run the PowerShell replacement script.
  const script=await fs.promises.readFile(result.script,'utf8');
  // 锁的是校验后文件被替换的回归；真实替换会退出应用、覆盖程序，因此只检查生成脚本中的预检及顺序。
  assert.ok(script.includes('Get-FileHash')); assert.ok(script.includes('$expectedSize = 128'));
  assert.ok(script.indexOf('Get-FileHash')<script.indexOf('Copy-Item'));
  // 锁的是预检失败时误恢复旧备份；真实更新不在本机执行，因此检查生成脚本的回滚条件。
  assert.ok(script.includes('$replacing -and'));
}));

/* R338：为 lib/update-file.js 的各个拒绝分支与多块哈希路径补行为覆盖（覆盖率门禁受保护模块）。 */
function biggerExecutable(total) {
  /* 有效 PE 头：MZ、e_lfanew=0x40 指向 "PE\0\0"，正文其余字节任意；至少 1MB 以触发多块哈希。 */
  const bytes = Buffer.alloc(total, 0x41);
  bytes.write('MZ'); bytes.writeUInt32LE(0x40, 0x3c); bytes.write('PE\0\0', 0x40);
  return bytes;
}
t('元数据边界：null、非整数大小、过小大小、大写摘要与不存在的文件', () => fixture(async (root) => {
  const file = path.join(root, 'new.exe'); const bytes = biggerExecutable(1024 * 1024 + 128); fs.writeFileSync(file, bytes);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  await assert.rejects(() => verifyUpdateFile(file, null), /大小/);
  await assert.rejects(() => verifyUpdateFile(file, { assetSize: 100.5, assetSha256: hash }), /大小/);
  await assert.rejects(() => verifyUpdateFile(file, { assetSize: 63, assetSha256: hash }), /大小/);
  await assert.rejects(() => verifyUpdateFile(file, { assetSize: 0, assetSha256: hash }), /大小/);
  // 大写十六进制摘要合法（下载元数据的常见写法），比较时不区分大小写。
  const ok = await verifyUpdateFile(file, { assetSize: bytes.length, assetSha256: hash.toUpperCase() });
  assert.strictEqual(ok.size, bytes.length); assert.strictEqual(ok.sha256, hash);
  // 体积不符、目录、不存在的文件都必须拒绝，且不返回摘要。
  await assert.rejects(() => verifyUpdateFile(file, { assetSize: bytes.length + 1, assetSha256: hash }), /体积/);
  await assert.rejects(() => verifyUpdateFile(root, { assetSize: 128, assetSha256: hash }), /体积/);
  await assert.rejects(() => verifyUpdateFile(path.join(root, 'missing.exe'), { assetSize: 128, assetSha256: hash }), /ENOENT/);
}));
t('多块哈希与 PE 校验：超过 1MB 的文件逐块计算，短文件/坏 PE 头/坏签名分别报错', () => fixture(async (root) => {
  const file = path.join(root, 'big.exe');
  // 3MB + 17 字节：分三次读满 chunk，最后一次不足一块；摘要必须与整文件一致。
  const bytes = biggerExecutable(3 * 1024 * 1024 + 17); fs.writeFileSync(file, bytes);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const ok = await verifyUpdateFile(file, { assetSize: bytes.length, assetSha256: hash });
  assert.strictEqual(ok.size, bytes.length); assert.strictEqual(ok.sha256, hash);
  // 只有 MZ 但没有完整 64 字节头（用零填充凑够元数据要求的 64 字节）：读满 64 字节后 MZ 校验不过 → 不是有效可执行文件。
  const noMZ = Buffer.alloc(64, 0x58); fs.writeFileSync(file, noMZ);
  await assert.rejects(() => verifyUpdateFile(file, { assetSize: noMZ.length, assetSha256: crypto.createHash('sha256').update(noMZ).digest('hex') }), /可执行/);
  // 文件比元数据声明的小（metadata 允许 64 字节、实际文件只有 10 字节）：体积不符在打开前就被拒绝。
  const tiny = Buffer.from('MZ' + 'x'.repeat(8)); fs.writeFileSync(file, tiny);
  await assert.rejects(() => verifyUpdateFile(file, { assetSize: tiny.length, assetSha256: crypto.createHash('sha256').update(tiny).digest('hex') }), /大小/);
  // MZ 存在但 e_lfanew 指向文件之外 → PE 头无效。
  const badOff = Buffer.from(bytes); badOff.writeUInt32LE(0x7fffffff, 0x3c); fs.writeFileSync(file, badOff);
  await assert.rejects(() => verifyUpdateFile(file, { assetSize: badOff.length, assetSha256: crypto.createHash('sha256').update(badOff).digest('hex') }), /PE 头/);
  // MZ + 合法偏移但签名不是 PE\0\0 → PE 签名无效。
  const badSig = Buffer.from(bytes); badSig.write('XX\0\0', 0x40); fs.writeFileSync(file, badSig);
  await assert.rejects(() => verifyUpdateFile(file, { assetSize: badSig.length, assetSha256: crypto.createHash('sha256').update(badSig).digest('hex') }), /PE 签名/);
}));
t('isOwnUpdateArtifact 边界：空路径/空目录/别处同名包/非便携命名', () => {
  const { isOwnUpdateArtifact } = require('../lib/update-file');
  const base = path.join(os.tmpdir(), 'hehe-update-guard');
  assert.strictEqual(isOwnUpdateArtifact(null, base), false);
  assert.strictEqual(isOwnUpdateArtifact('', base), false);
  assert.strictEqual(isOwnUpdateArtifact(undefined, base), false);
  assert.strictEqual(isOwnUpdateArtifact(path.join(base, 'update', 'hehe-toolbox-Portable-0.14.5.exe'), null), false);
  assert.strictEqual(isOwnUpdateArtifact(path.join(base, 'update', 'hehe-toolbox-Portable-0.14.5.exe'), ''), false);
  assert.strictEqual(isOwnUpdateArtifact(path.join(base, 'update', 'hehe-toolbox-Portable-0.14.5.exe'), base), true);
  assert.strictEqual(isOwnUpdateArtifact(path.join(base, 'update', 'other-0.14.5.exe'), base), false);
  assert.strictEqual(isOwnUpdateArtifact(path.join(base, 'other', 'hehe-toolbox-Portable-0.14.5.exe'), base), false);
});
done();
