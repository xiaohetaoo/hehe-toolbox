'use strict';
/* 自动更新的接线检查。
 * 判据逻辑由 test-auto-update.js（28 条）覆盖；这里锁「真的接上了」：
 *   · 设置项存在且默认关
 *   · 通道主进程与渲染层都登记了
 *   · 发版流程真的产出并上传安装包 + latest.yml（否则自动更新永远查不到新版）
 *   · 安装必须经用户确认（不能有静默 quitAndInstall）
 */
const fs = require('fs');
const path = require('path');
const { readSrc } = require('./lib/harness');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const main = readSrc('main.js') + String.fromCharCode(10) + readSrc('ipc/update.js');
const prefs = readSrc('lib/prefs-spec.js');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

t('AW1 autoUpdate 设置项存在且**默认关**', () => {
  /* 锁的是：默认开 —— 用户没要求，软件自己改版本，这是很重的行为。 */
  assert.ok(/autoUpdate:\s*\{\s*def:\s*false/.test(prefs),
    'autoUpdate 默认值不是 false');
});

t('AW2 两个新通道主进程与渲染层都登记了', () => {
  /* 锁的是：只在一边加 —— 渲染层 invoke 会拿到 undefined 或直接报错。 */
  const lib = readSrc('lib/channels.js');
  const js = readSrc('js/channels.js');
  for (const k of ['AUTO_STATE', 'INSTALL_NOW']) {
    /* 锁的是：这条守卫防的是自动更新「该做时不做 / 不该做时做了」——
     * 前者功能失效，后者会改用户的软件版本。只能源码断言：要验的是
     * 注册/调用/上传清单的存在与否这个结构事实。 */
    assert.ok(new RegExp(k + ':').test(lib), 'lib/channels.js 缺 ' + k);
    /* 锁的是：这条守卫防的是自动更新「该做时不做 / 不该做时做了」——
     * 前者功能失效，后者会改用户的软件版本。只能源码断言：要验的是
     * 注册/调用/上传清单的存在与否这个结构事实。 */
    assert.ok(new RegExp(k + ':').test(js), 'js/channels.js 缺 ' + k);
  }
});

t('AW3 主进程注册了两个 handler', () => {
  /* 锁的是：这条守卫防的是自动更新「该做时不做 / 不该做时做了」——
   * 前者功能失效，后者会改用户的软件版本。只能源码断言：要验的是
   * 注册/调用/上传清单的存在与否这个结构事实。 */
  assert.ok(/handle\(CH\.UPDATE\.AUTO_STATE/.test(main), '没有 AUTO_STATE handler');
  /* 锁的是：这条守卫防的是自动更新「该做时不做 / 不该做时做了」——
   * 前者功能失效，后者会改用户的软件版本。只能源码断言：要验的是
   * 注册/调用/上传清单的存在与否这个结构事实。 */
  assert.ok(/handle\(CH\.UPDATE\.INSTALL_NOW/.test(main), '没有 INSTALL_NOW handler');
});

t('AW4 自动下载只在**查到有新版**时才触发', () => {
  /* 锁的是：每次启动都去下载 —— 没新版也下一遍，白耗带宽。 */
  const i = main.indexOf('autoUpdateMaybeDownload(r)');
  assert.ok(i > 0, '找不到调用点');
  const ctx = main.slice(Math.max(0, i - 200), i + 60);
  /* 锁的是：这条守卫防的是自动更新「该做时不做 / 不该做时做了」——
   * 前者功能失效，后者会改用户的软件版本。只能源码断言：要验的是
   * 注册/调用/上传清单的存在与否这个结构事实。 */
  assert.ok(/r\s*&&\s*r\.hasUpdate/.test(ctx), '调用前没有判 hasUpdate');
});

t('AW5 下载完成后**不自动安装**（必须用户确认）', () => {
  /* 锁的是：update-downloaded 里直接 quitAndInstall —— 用户手上的活
   * 会被扔掉，而他根本没同意过重启。这是自动更新最容易做错的地方。 */
  const i = main.indexOf("au.on('update-downloaded'");
  assert.ok(i > 0, '找不到 update-downloaded 事件');
  const seg = main.slice(i, i + 500);
  /* 锁的是：这条守卫防的是自动更新「该做时不做 / 不该做时做了」——
   * 前者功能失效，后者会改用户的软件版本。只能源码断言：要验的是
   * 注册/调用/上传清单的存在与否这个结构事实。 */
  assert.ok(!/quitAndInstall/.test(seg),
    'update-downloaded 里调了 quitAndInstall —— 会在用户不知情时重启');
});

t('AW6 安装前检查是否有任务在跑', () => {
  /* 锁的是：用户正在压制 20 分钟视频时被重启。 */
  const i = main.indexOf('handle(CH.UPDATE.INSTALL_NOW');
  assert.ok(i > 0);
  const seg = main.slice(i, i + 900);
  /* 锁的是：这条守卫防的是自动更新「该做时不做 / 不该做时做了」——
   * 前者功能失效，后者会改用户的软件版本。只能源码断言：要验的是
   * 注册/调用/上传清单的存在与否这个结构事实。 */
  assert.ok(/canInstall\(/.test(seg), 'INSTALL_NOW 没有走 canInstall 判定');
  /* 锁的是：这条守卫防的是自动更新「该做时不做 / 不该做时做了」——
   * 前者功能失效，后者会改用户的软件版本。只能源码断言：要验的是
   * 注册/调用/上传清单的存在与否这个结构事实。 */
  assert.ok(/jobs\.size/.test(seg), '没有检查在跑的任务数');
});

t('AW7 发版流程产出 NSIS 安装包', () => {
  /* 锁的是：只构建 portable —— 自动更新永远没有载体。 */
  const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.ok(/electron-builder --win nsis/.test(yml), '发版流程没有构建 NSIS');
  assert.ok(/hehe-toolbox-Setup-/.test(yml), '没有校验 Setup 安装包存在');
});

t('AW8 发版流程上传 latest.yml（自动更新的元数据）', () => {
  /* 锁的是：只传 exe 不传 latest.yml —— electron-updater 永远查不到新版，
   * 而且不会有任何报错，是最难查的一类。 */
  const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  assert.ok(/dist\/latest\.yml/.test(yml), '上传列表里没有 latest.yml');
});

t('AW9 electron-updater 是惰性加载的（不拖慢启动）', () => {
  /* 锁的是：**顶层** require —— 开发模式下每次启动都加载一堆用不到的东西。
   *
   * 【判据是"没有顶层 require"，不是"只有一处 require"】
   * main.js 里有两处，都在函数体内（updateCheckImpl 的旧调用点 +
   * getAutoUpdater 的新调用点），两处都是惰性的，都合规。
   * 检查方式：每一处 require 前面最近的那个 `function xxx` 必须存在，
   * 且该函数声明在 require 之前 —— 说明它在函数体里。 */
  const re = /require\('electron-updater'\)/g;
  let m;
  let checked = 0;
  while ((m = re.exec(main))) {
    const before = main.slice(0, m.index);
    const fnStart = before.lastIndexOf('function ');
    assert.ok(fnStart > 0, 'L' + (before.split('\n').length) + ' 处的 require 不在任何函数里（顶层加载）');
    /* 顶层 require 会在文件最前 200 行；函数体内的必然更靠后 */
    const lineNo = before.split('\n').length;
    assert.ok(lineNo > 200, 'L' + lineNo + ' 处的 require 太靠前，疑似顶层加载');
    checked++;
  }
  assert.ok(checked >= 1, '找不到 electron-updater 的 require');
});

t('AW10 便携版不会被标记为可自动更新', () => {
  /* 锁的是：便携版也去下载安装 —— 它没有安装目录，装了会坏。 */
  const i = main.indexOf('function autoUpdateEnv');
  assert.ok(i > 0);
  const seg = main.slice(i, i + 500);
  /* 锁的是：这条守卫防的是自动更新「该做时不做 / 不该做时做了」——
   * 前者功能失效，后者会改用户的软件版本。只能源码断言：要验的是
   * 注册/调用/上传清单的存在与否这个结构事实。 */
  assert.ok(/PORTABLE_EXECUTABLE_FILE|HEHE_PORTABLE/.test(seg),
    'autoUpdateEnv 没有判便携版');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
