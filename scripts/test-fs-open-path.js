'use strict';
/* FS.OPEN_PATH 的安全边界：通用“打开”不能把代码/脚本交给系统关联执行。
 *
 * 这条通道被搜索结果的“打开”、快捷启动和系统面板共用。超级拖拽走的是
 * SUPER.OPEN，另一条链路；如果只在那边拦截，搜索结果里点开 .py 仍可能启动
 * Python 解释器。这里用最小依赖注册 ipc/fs-ops，只调用 OPEN_PATH，并把
 * shell.openPath 换成一个记录器，确保拒绝分支不会碰真实进程。
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSuite } = require('./lib/harness');
const { t, done } = createSuite({ order: 'sequential' });
const CH = require('../lib/channels').CHANNELS;
const register = require('../ipc/fs-ops');

const handlers = new Map();
const opened = [];
const deps = {
  handle: (ch, fn) => handlers.set(ch, fn),
  send: () => {},
  jobs: new Map(),
  fmtErr: (e) => e,
  setLatestCancelable: () => {},
  fs,
  fsp: fs.promises,
  path,
  os,
  crypto: require('crypto'),
  shell: {
    openPath: async (p) => { opened.push(p); return ''; },
  },
  AdmZip: require('adm-zip'),
  pathGuard: require('../lib/path-guard'),
  tempNames: require('../lib/temp-names'),
  fsOps: require('../lib/fs-ops'),
  archiveGuard: require('../lib/archive-guard'),
  uniqueTarget: null,
  isOwnTempName: () => false,
};
register({
  nextJobSeq: () => 1,
}, deps);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-open-'));
const txt = path.join(tmp, '说明.txt');
const py = path.join(tmp, '脚本.py');
const bat = path.join(tmp, '安装.bat');
const fakeFolder = path.join(tmp, '看起来像程序.exe');
fs.writeFileSync(txt, 'hello', 'utf8');
fs.writeFileSync(py, 'print("hi")\n', 'utf8');
fs.writeFileSync(bat, '@echo off\r\necho hi\r\n');
fs.mkdirSync(fakeFolder, { recursive: true });

function invoke(ch, ...args) {
  const fn = handlers.get(ch);
  assert.ok(fn, '通道没有注册：' + ch);
  return fn({}, ...args);
}

t('FSOPEN1 拒绝相对路径，避免按主进程 cwd 打开错文件', async () => {
  await assert.rejects(() => invoke(CH.FS.OPEN_PATH, 'relative.txt'), /绝对路径/);
});

t('FSOPEN2 代码和脚本的默认打开不能落到 shell 执行', async () => {
  opened.length = 0;
  await assert.rejects(() => invoke(CH.FS.OPEN_PATH, py), /代码或脚本|编辑器/);
  await assert.rejects(() => invoke(CH.FS.OPEN_PATH, bat), /代码或脚本|编辑器/);
  assert.deepStrictEqual(opened, [], '被拒绝的代码/脚本不能进入 shell.openPath');
});

t('FSOPEN3 普通文本仍走系统默认打开', async () => {
  opened.length = 0;
  await invoke(CH.FS.OPEN_PATH, txt);
  assert.deepStrictEqual(opened, [txt]);
});

t('FSOPEN4 快捷启动等明确入口可用 allowUnsafe 放行', async () => {
  opened.length = 0;
  await invoke(CH.FS.OPEN_PATH, py, { allowUnsafe: true });
  assert.deepStrictEqual(opened, [py]);
});

t('FSOPEN5 扩展名像程序的文件夹仍按文件夹打开', async () => {
  opened.length = 0;
  await invoke(CH.FS.OPEN_PATH, fakeFolder);
  assert.deepStrictEqual(opened, [fakeFolder]);
});

process.on('exit', () => {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
});
done();
