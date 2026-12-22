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
  /* 真实 PowerShell 行为回归（仅 Windows）：成功替换、注入替换后失败回滚、手动回滚脚本、缺备份失败。
   * 必须留在同一个用例里：__electronMock 是进程级共享状态，拆成并行异步用例会互相覆盖。 */
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot || 'C:\\Windows';
    const psExe = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const whereExe = path.join(systemRoot, 'System32', 'where.exe');
    const whoamiExe = path.join(systemRoot, 'System32', 'whoami.exe');
    if (fs.existsSync(psExe) && fs.existsSync(whereExe) && fs.existsSync(whoamiExe)) {
      const { spawnSync } = require('child_process');
      const target = __electronMock.exe;
      const backup = target + '.bak';
      fs.copyFileSync(whoamiExe, target);
      const realNew = path.join(update, 'hehe-toolbox-Portable-9.9.9.exe');
      fs.copyFileSync(whereExe, realNew);
      const realBytes = await fs.promises.readFile(realNew);
      metadata = {
        assetName: path.basename(realNew),
        assetSize: realBytes.length,
        assetSha256: crypto.createHash('sha256').update(realBytes).digest('hex'),
      };
      const realResult = await fn({ newExe: realNew, dryRun: true });
      const runPs = (scriptPath, tempDir) => spawnSync(psExe, [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
      ], { encoding: 'utf8', timeout: 30000, env: { ...process.env, TEMP: tempDir, TMP: tempDir } });
      const readLogs = async (dir) => {
        const names = await fs.promises.readdir(dir);
        const parts = await Promise.all(names.map((f) => fs.promises.readFile(path.join(dir, f), 'utf8')));
        return parts.join('\n');
      };
      const patchPid = (text) => text.replace(/\$targetPid = \d+/, '$targetPid = 2147483646');
      /* 测试不真正拉起外部 exe（避免 Start-Process 在受限/无桌面环境挂起），只把启动语句替换成占位输出；
       * 启动语句本身用下面的源码包含断言锁住。 */
      const safeLaunch = (text) => text.replace(/Start-Process -FilePath \$target/g, 'Write-Output "launch-skipped"');
      const rawApply = await fs.promises.readFile(realResult.script, 'utf8');
      const rawRollback = await fs.promises.readFile(realResult.rollbackScript, 'utf8');
      assert.ok(rawApply.includes('Start-Process -FilePath $target'), '替换脚本应包含启动新版语句');
      assert.ok(rawRollback.includes('Start-Process -FilePath $target'), '回滚脚本应包含启动恢复版本语句');

      const okScript = path.join(root, 'apply-ok.ps1');
      fs.writeFileSync(okScript, safeLaunch(patchPid(rawApply)));
      const okTmp = path.join(root, 'tmp-ok'); fs.mkdirSync(okTmp);
      const okRun = runPs(okScript, okTmp);
      assert.strictEqual(okRun.status, 0, '成功替换脚本应退出 0：' + (okRun.stderr || okRun.stdout) + '\n' + await readLogs(okTmp));
      assert.deepStrictEqual(await fs.promises.readFile(target), realBytes, '目标 exe 应替换为新版');
      assert.deepStrictEqual(await fs.promises.readFile(backup), await fs.promises.readFile(whoamiExe), '应生成旧版备份');
      assert.strictEqual(fs.existsSync(realNew), false, '成功拉起新版后应清理下载包');
      assert.ok((await readLogs(okTmp)).includes('replaced:'), '应写入 replaced 日志');

      const jump = path.join(root, 'apply-fail.ps1');
      const badScript = safeLaunch(patchPid(rawApply)).replace(
        '$dstLen = (Get-Item -LiteralPath $target).Length',
        'throw "simulated post-replace failure"\r\n  $dstLen = (Get-Item -LiteralPath $target).Length');
      assert.notStrictEqual(badScript, safeLaunch(patchPid(rawApply)), '故障注入锚点必须存在');
      fs.writeFileSync(jump, badScript);
      fs.copyFileSync(whoamiExe, target);
      fs.writeFileSync(realNew, realBytes);
      const failTmp = path.join(root, 'tmp-fail'); fs.mkdirSync(failTmp);
      const failRun = runPs(jump, failTmp);
      assert.strictEqual(failRun.status, 1, '注入替换后失败应以 1 退出');
      assert.deepStrictEqual(await fs.promises.readFile(target), await fs.promises.readFile(backup), '替换失败后目标必须还原为旧版');
      assert.strictEqual(fs.existsSync(realNew), true, '失败后保留下载包供重试');
      const failLog = await readLogs(failTmp);
      assert.ok(failLog.includes('restored-from-backup'), '失败日志应记录 restored-from-backup：' + failLog);
      assert.ok(failLog.includes('simulated post-replace failure'), '失败日志应保留原始原因：' + failLog);

      fs.writeFileSync(target, 'broken-half-file');
      const rbScript = path.join(root, 'rollback-test.ps1');
      fs.writeFileSync(rbScript, safeLaunch(rawRollback));
      const rbTmp = path.join(root, 'tmp-rb'); fs.mkdirSync(rbTmp);
      const rbRun = runPs(rbScript, rbTmp);
      assert.strictEqual(rbRun.status, 0, '回滚脚本应退出 0：' + (rbRun.stderr || rbRun.stdout) + '\n' + await readLogs(rbTmp));
      assert.deepStrictEqual(await fs.promises.readFile(target), await fs.promises.readFile(backup), '回滚脚本应把备份还原到目标');
      assert.ok((await readLogs(rbTmp)).includes('rolled-back:'), '回滚日志应记录 rolled-back');

      fs.unlinkSync(backup);
      fs.writeFileSync(target, 'keep-this');
      const missTmp = path.join(root, 'tmp-miss'); fs.mkdirSync(missTmp);
      const missRun = runPs(rbScript, missTmp);
      assert.strictEqual(missRun.status, 1, '缺备份时回滚脚本必须失败退出');
      assert.strictEqual(await fs.promises.readFile(target, 'utf8'), 'keep-this', '缺备份时不能破坏现存目标');
      assert.ok((await readLogs(missTmp)).includes('rollback-failed:'), '缺备份日志应记录 rollback-failed');
    }
  }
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
t('更新脚本生成纯函数：路径转义、摘要兜底与回滚校验顺序稳定', () => {
  const { buildApplyScript, buildRollbackScript } = require('../lib/update-scripts');
  const quote = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  const info = {
    pid: 4321, newExe: "C:\\Users\\O'Brien\\new.exe", target: 'C:\\Apps\\current.exe',
    backup: 'C:\\Apps\\current.exe.bak', sha256: 'a'.repeat(64), size: 128,
  };
  const applyText = buildApplyScript(info, quote);
  assert.ok(applyText.includes("O''Brien"), '单引号必须按 PowerShell 规则转义');
  assert.ok(applyText.includes('$targetPid = 4321'));
  assert.ok(applyText.includes('$expectedSize = 128'));
  assert.ok(applyText.includes('Get-FileHash') && applyText.includes('ComputeHash'), '摘要助手应包含 cmdlet 与 .NET 回退');
  assert.ok(applyText.indexOf('Get-FileHash') < applyText.indexOf('Copy-Item'), '摘要预检必须在复制替换之前');
  assert.ok(applyText.includes('restored-from-backup') && applyText.includes('manual-restore-required'));
  assert.ok(applyText.includes('Start-Process -FilePath $target'));
  const rbText = buildRollbackScript(info.target, info.backup, quote);
  assert.ok(rbText.includes("'" + info.backup + "'"));
  assert.ok(rbText.includes('rollback-failed') && rbText.includes('exit 1'));
  assert.ok(rbText.indexOf('rolled-back') < rbText.indexOf('Start-Process'), '回滚成功日志必须先于启动尝试');
  assert.strictEqual(buildApplyScript(info, quote), applyText, '纯函数输出必须确定一致');
});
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
