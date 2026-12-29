'use strict';
/* 超级拖拽主进程契约：INFO 返回字段、类型判定、路径守卫、错误分支。
 *
 * ============ 锁的是哪几类事故 ============
 *   ① INFO 返回的 recommended 缺 canInstall/builtin —— 渲染层会画出
 *      「安装 undefined」或把系统自带软件也当可安装；
 *   ② 相对路径被接受 —— 主进程按自己的 cwd 解析，打开的可能不是用户拖的文件；
 *   ③ 脚本/程序没带风险标记 —— 卡片主按钮会变成直接运行；
 *   ④ 一次拖 501 个文件不拒绝 —— stat 队列被打满，窗口像卡死。
 *
 * 不真的启动外部程序：OPEN 只测拒绝分支（另测资源管理器走 shell 的成功
 * 分支）；INSTALL 只测未知 appId 拒绝。
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createSuite } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const register = require('../ipc/file-actions');

const handlers = new Map();
const sent = [];
const shellOpened = [];
let storeData = { settings: {} };
register({
  handle: (ch, fn) => handlers.set(ch, fn),
  send: (ch, data) => sent.push({ ch, data }),
  fs,
  fsp: fs.promises,
  path,
  shell: {
    openPath: async (p) => { shellOpened.push(p); return ''; },
  },
  getStore: () => storeData,
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'super-ipc-'));
const video = path.join(tmp, '演示.mp4');
const script = path.join(tmp, '安装.bat');
const py = path.join(tmp, '演示.py');
const php = path.join(tmp, '演示.php');
const exe = path.join(tmp, '安装程序.exe');
const folder = path.join(tmp, '资料');
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(video, Buffer.from([0, 0, 0, 1]));
fs.writeFileSync(script, '@echo off\r\necho hi\r\n');
fs.writeFileSync(py, 'print("hi")\n', 'utf8');
fs.writeFileSync(php, '<?php echo "hi";\n', 'utf8');
fs.writeFileSync(exe, Buffer.from([0x4d, 0x5a]));

function invoke(ch, ...args) {
  const fn = handlers.get(ch);
  assert.ok(fn, '通道没有注册：' + ch);
  return fn({}, ...args);
}

t('SI1 INFO 返回渲染层需要的全部字段', async () => {
  const list = await invoke(CH.SUPER.INFO, [video, script, folder]);
  assert.strictEqual(list.length, 3);
  const v = list[0];
  assert.strictEqual(v.kind.id, 'video');
  assert.strictEqual(v.recommended.id, 'potplayer');
  assert.strictEqual(typeof v.installed, 'boolean');
  assert.strictEqual(typeof v.recommended.canInstall, 'boolean');
  assert.ok(v.previewUrl && v.previewUrl.startsWith('file://'), '视频要能 file:// 预览');
  assert.ok(Array.isArray(v.alternatives), '备选必须是数组');

  const s = list[1];
  assert.strictEqual(s.kind.id, 'script');
  assert.strictEqual(s.kind.risk, 'script');
  assert.strictEqual(s.recommended.id, 'notepad');

  const d = list[2];
  assert.strictEqual(d.kind.id, 'folder');
  assert.strictEqual(d.isDir, true);
  assert.strictEqual(d.previewUrl, null);
});

t('SI2 501 个文件被拒绝，避免 stat 队列被打满', async () => {
  await assert.rejects(() => invoke(CH.SUPER.INFO, new Array(501).fill(video)), /最多查看 500/);
});

t('SI3 相对路径不进入文件系统，返回可读错误', async () => {
  const list = await invoke(CH.SUPER.INFO, ['relative.txt']);
  assert.strictEqual(list.length, 1);
  assert.ok(list[0].error, '相对路径应返回 error 字段');
  assert.ok(!list[0].kind, '相对路径不应继续判类型');
});

t('SI4 OPEN 拒绝相对路径与未知 appId', async () => {
  await assert.rejects(() => invoke(CH.SUPER.OPEN, 'relative.txt'), /绝对路径/);
  await assert.rejects(() => invoke(CH.SUPER.OPEN, video, 'not-in-catalog'), /推荐软件目录/);
});

t('SI5 INSTALL 拒绝未知 appId，不执行任何安装', async () => {
  await assert.rejects(() => invoke(CH.SUPER.INSTALL, 'not-in-catalog'), /推荐软件目录/);
});

t('SI6 DETECT 返回每个推荐软件的检测结果', async () => {
  const r = await invoke(CH.SUPER.DETECT);
  assert.ok(r && r.detected && typeof r.detected === 'object');
  for (const id of ['potplayer', 'honeyview', 'explorer', 'notepad']) {
    assert.ok(id in r.detected, '检测结果缺少 ' + id);
    const v = r.detected[id];
    assert.ok(v === null || (typeof v === 'string' && path.isAbsolute(v)),
      id + ' 的检测结果只能是 null 或绝对路径，实际 ' + v);
  }
});

t('SI7 未安装的推荐软件不会被谎报为可打开', async () => {
  const list = await invoke(CH.SUPER.INFO, [video]);
  const v = list[0];
  if (v.installed) assert.ok(v.exePath && fs.existsSync(v.exePath), 'installed=true 必须有真实 exePath');
  else assert.strictEqual(v.exePath, null, 'installed=false 时 exePath 必须为 null');
});

t('SI8 INFO 接受用户的打开方式偏好，且非法值回退默认', async () => {
  const picked = await invoke(CH.SUPER.INFO, [py], { code: 'notepad' });
  assert.strictEqual(picked[0].primary.id, 'notepad', '用户选了记事本，INFO 的 primary 应跟着变');
  assert.strictEqual(picked[0].installed, true);

  const invalid = await invoke(CH.SUPER.INFO, [py], { code: 'not-in-catalog' });
  assert.notStrictEqual(invalid[0].primary.id, 'not-in-catalog',
    '非法偏好不能把一个不存在的软件变成主按钮');
  assert.strictEqual(invalid[0].primary.id, 'notepad',
    '非法偏好应回退到现有的默认/备选选择');
});

t('SI9 系统默认偏好返回 system，不伪造 exe', async () => {
  const list = await invoke(CH.SUPER.INFO, [video], { video: '__system__' });
  const v = list[0];
  assert.strictEqual(v.system, true);
  assert.strictEqual(v.installed, true);
  assert.strictEqual(v.exePath, null);
  assert.ok(v.primary && v.primary.system, 'primary 应标记 system');
});

t('SI10 自定义程序：存在时可用，丢失时如实报告', async () => {
  const where = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe');
  assert.ok(fs.existsSync(where), '测试机缺少 where.exe');
  storeData = {
    settings: {
      superDropApps: {
        video: { type: 'custom', path: where, name: 'where' },
      },
    },
  };
  const ok = (await invoke(CH.SUPER.INFO, [video], storeData.settings.superDropApps))[0];
  assert.ok(ok.primary && ok.primary.custom, '自定义程序应成为 primary');
  assert.strictEqual(ok.installed, true);
  assert.strictEqual(ok.customMissing, false);

  storeData = {
    settings: {
      superDropApps: {
        video: { type: 'custom', path: path.join(tmp, '没有这个程序.exe'), name: 'gone' },
      },
    },
  };
  const gone = (await invoke(CH.SUPER.INFO, [video], storeData.settings.superDropApps))[0];
  assert.strictEqual(gone.installed, false);
  assert.strictEqual(gone.customMissing, true);
  assert.strictEqual(gone.exePath, null);
});

t('SI11 自定义程序只能用于保存它的那类文件', async () => {
  const where = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe');
  storeData = {
    settings: {
      superDropApps: {
        image: { type: 'custom', path: where, name: 'where' },
      },
    },
  };
  await assert.rejects(
    () => invoke(CH.SUPER.OPEN, video, undefined, where),
    /还没有保存为打开方式/,
    '把图片的自定义程序拿去打开视频必须被拒绝',
  );
});

t('SI12 INFO 对已不存在的文件返回 error，而不是画成可打开的卡', async () => {
  const missing = path.join(tmp, '拖入后就被删掉.mp4');
  const list = await invoke(CH.SUPER.INFO, [missing]);
  assert.strictEqual(list.length, 1);
  assert.ok(list[0].error, '文件不存在时必须返回 error 字段');
  assert.ok(!list[0].kind, '文件不存在时不应继续判类型');
});

t('SI13 OPEN 资源管理器走 shell.openPath，而不是 spawn explorer.exe', async () => {
  shellOpened.length = 0;
  const r = await invoke(CH.SUPER.OPEN, folder, 'explorer');
  assert.deepStrictEqual(shellOpened, [folder], '资源管理器应把路径交给 shell.openPath');
  assert.strictEqual(r.default, true);
});

t('SI14 程序/安装包只做介绍：IPC 也不能绕过运行', async () => {
  /* 锁的是：渲染层虽然隐藏了 exe 的打开按钮，但 IPC 仍可被直接调用。
   * 主进程必须自己拒绝，否则 shell.openPath 会把 exe 跑起来。 */
  await assert.rejects(() => invoke(CH.SUPER.OPEN, exe), /只做介绍/);
  await assert.rejects(() => invoke(CH.SUPER.OPEN_WITH_DIALOG, exe), /只做介绍/);
  const list = await invoke(CH.SUPER.INFO, [exe]);
  assert.strictEqual(list[0].kind.risk, 'executable');
});

t('SI15 资源管理器只打开文件夹/磁盘镜像；扩展名像 exe 的文件夹仍可打开', async () => {
  await assert.rejects(() => invoke(CH.SUPER.OPEN, video, 'explorer'), /只能打开文件夹或磁盘镜像/);
  const fakeFolder = path.join(tmp, '看起来像程序.exe');
  fs.mkdirSync(fakeFolder, { recursive: true });
  shellOpened.length = 0;
  const r = await invoke(CH.SUPER.OPEN, fakeFolder, 'explorer');
  assert.deepStrictEqual(shellOpened, [fakeFolder]);
  assert.strictEqual(r.default, true);
});

t('SI16 可执行代码不能走系统默认关联', async () => {
  /* .py 在 Windows 上可能关联到 python.exe；没有编辑器 appId 时不能
   * 把默认打开交给 shell.openPath，否则点「打开」就会执行脚本。 */
  await assert.rejects(() => invoke(CH.SUPER.OPEN, py), /编辑器/);
  const list = await invoke(CH.SUPER.INFO, [py], { code: '__system__' });
  assert.strictEqual(list[0].system, false, 'INFO 不能把系统默认回给 Python');
  assert.ok(list[0].primary && list[0].primary.id === 'notepad', '应回退到记事本');
  const phpList = await invoke(CH.SUPER.INFO, [php], { code: '__system__' });
  assert.strictEqual(phpList[0].system, false, 'INFO 不能把系统默认回给 PHP');
  assert.ok(phpList[0].primary && phpList[0].primary.id === 'notepad', 'PHP 也应回退到记事本');
});

t('SI17 脚本的默认打开不能落到 shell 执行', async () => {
  /* .bat/.cmd 的系统默认动作是执行脚本。即使渲染层被注入或状态错乱，
   * 没有 appId 的 OPEN 也不能把 .bat 交给 shell.openPath。 */
  shellOpened.length = 0;
  await assert.rejects(() => invoke(CH.SUPER.OPEN, script), /脚本|代码/);
  assert.deepStrictEqual(shellOpened, [], '脚本不能进入 shell.openPath');
});

process.on('exit', () => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});
t('SI18 INSTALL_CANCEL 没在下载时如实返回未取消', async () => {
  const r = await invoke(CH.SUPER.INSTALL_CANCEL, 'uvr');
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.cancelled, false);
});

t('SI19 OPEN_APP 只认目录里的 appId，未检测到路径时不启动任何程序', async () => {
  await assert.rejects(() => invoke(CH.SUPER.OPEN_APP, 'not-in-catalog'), /推荐软件目录/);
  await assert.rejects(() => invoke(CH.SUPER.OPEN_APP, 'C:\\Windows\\System32\\calc.exe'), /推荐软件目录/);
  const d = await invoke(CH.SUPER.DETECT);
  const notInstalled = Object.keys(d.detected).find((id) => !d.detected[id]);
  assert.ok(notInstalled, '本机至少应有一个未安装的推荐软件可供测试');
  const r = await invoke(CH.SUPER.OPEN_APP, notInstalled);
  assert.strictEqual(r.ok, false);
  assert.ok(/没有检测到|安装/.test(r.error), r.error);
});

done();
