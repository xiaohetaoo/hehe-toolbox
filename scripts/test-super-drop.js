'use strict';
/* 超级拖拽：文件类型说明、推荐软件目录与接线守卫。
 *
 * ============ 锁的是哪几类事故 ============
 *   ① 类型表指向一个不存在的 appId —— 卡片主按钮会变成「安装 undefined」；
 *   ② 脚本文件被当成普通代码 —— 小白双击后被直接执行；
 *   ③ drop-open 在超级拖拽之前展开目录 —— 拖一个文件夹进来会先炸出几百个文件；
 *   ④ IPC 层用裸字符串注册通道 —— 通道审计脚本扫不到，日后改名会静默断链。
 *
 * 这些都不是「跑起来才看得见」的错：界面会装作正常，直到用户点下去。
 */
const assert = require('assert');

const { t, done } = require('./lib/harness');
const FileKind = require('../lib/file-kind.js');
const AppCatalog = require('../lib/app-catalog.js');
const SuperDropPrefs = require('../lib/super-drop-prefs.js');

t('SD1 每个类型的默认软件与备选都在推荐目录里', () => {
  /* 锁的是：类型表引用了不存在的 appId。界面上会显示「安装 undefined」。 */
  const missing = [];
  for (const id of Object.keys(FileKind.KINDS)) {
    const k = FileKind.KINDS[id];
    if (k.appId && !AppCatalog.get(k.appId)) missing.push(id + ' → ' + k.appId);
    for (const alt of (k.altApps || [])) {
      if (!AppCatalog.get(alt)) missing.push(id + ' 备选 → ' + alt);
    }
  }
  assert.deepStrictEqual(missing, [], '类型表引用了不存在的软件：' + missing.join('、'));
});

t('SD2 常见扩展名映射到正确类型，且说明是中文人话', () => {
  const cases = [
    ['a.mp4', 'video'], ['a.MKV', 'video'], ['a.png', 'image'],
    ['a.jpg', 'image'], ['a.pdf', 'pdf'], ['a.docx', 'word'],
    ['a.xlsx', 'spreadsheet'], ['a.pptx', 'slides'], ['a.zip', 'archive'],
    ['a.exe', 'executable'], ['a.msi', 'executable'], ['a.epub', 'ebook'],
    ['a.dwg', 'cad'], ['a.stl', 'model3d'], ['a.woff2', 'font'],
  ];
  for (const [p, want] of cases) {
    const k = FileKind.kindOf(p);
    assert.strictEqual(k.id, want, p + ' 应为 ' + want + '，实际 ' + k.id);
    assert.ok(k.descZh && k.descZh.length > 8, p + ' 缺少中文说明');
    assert.ok(k.descZh.indexOf('H.264') < 0 && k.descZh.indexOf('容器') < 0,
      p + ' 的说明不应出现面向小白的术语');
  }
});

t('SD3 脚本必须标风险，不能当普通代码', () => {
  /* 锁的是：.bat / .ps1 被归到 code，界面主按钮变成「打开」→ 记事本，
   * 看上去安全，但用户在「更多」里仍可能误点系统默认运行。风险标记
   * 让卡片先给一句警告，并把主按钮改成「用记事本打开」。 */
  for (const p of ['a.bat', 'a.cmd', 'a.ps1', 'a.vbs', 'a.hta', 'a.reg']) {
    const k = FileKind.kindOf(p);
    assert.strictEqual(k.id, 'script', p + ' 应为 script，实际 ' + k.id);
    assert.strictEqual(k.risk, 'script', p + ' 必须带 script 风险标记');
    assert.strictEqual(FileKind.isDangerous(p), true, p + ' 必须被 isDangerous 拦住');
  }
  assert.strictEqual(FileKind.kindOf('a.js').risk, null, '.js 是代码，不应误标脚本');
});

t('SD4 文件夹与无扩展名有兜底，不会返回 undefined', () => {
  const dir = FileKind.kindOf('C:\\work\\资料', { isDir: true });
  assert.strictEqual(dir.id, 'folder');
  const unknown = FileKind.kindOf('C:\\work\\README');
  assert.strictEqual(unknown.id, 'unknown');
  assert.ok(unknown.labelZh && unknown.descZh, '兜底类型必须有说明');
  assert.strictEqual(FileKind.kindOf('').id, 'unknown', '空路径也要有兜底');
});

t('SD5 推荐软件目录字段完整、官网只允许 http(s)', () => {
  const ids = AppCatalog.all();
  assert.ok(ids.length >= 15, '推荐软件太少，可能被误删：' + ids.length);
  for (const id of ids) {
    const a = AppCatalog.get(id);
    assert.ok(a.nameZh && a.nameEn, id + ' 缺中英文名');
    assert.ok(a.noteZh && a.noteEn, id + ' 缺中英文说明');
    assert.ok(a.sizeZh && a.sizeEn, id + ' 缺体积文案');
    assert.ok(/^https?:\/\//.test(a.officialUrl), id + ' 官网必须是 http(s)：' + a.officialUrl);
    assert.ok(Array.isArray(a.paths), id + ' paths 必须是数组');
    assert.ok(Array.isArray(AppCatalog.appPathsOf(id)), id + ' appPathsOf 必须返回数组');
    if (a.wingetId) assert.ok(/^[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+$/.test(a.wingetId), id + ' wingetId 形态可疑：' + a.wingetId);
  }
});

t('SD6 SUPER 通道组已登记，安装进度是纯推送', () => {
  /* 锁的是：通道表漏登记/名字漂移。渲染层 invoke 会直接 reject，
   * 卡片看着正常、点下去没反应。这里只做表级行为断言，不读源码。 */
  const ch = require('../lib/channels.js');
  const flat = ch.flatten();
  for (const key of ['INFO', 'DETECT', 'OPEN', 'OPEN_WITH_DIALOG', 'INSTALL', 'INSTALL_PROGRESS']) {
    assert.strictEqual(flat['SUPER.' + key], 'super:' + key.toLowerCase().replace(/_/g, '-'),
      'SUPER.' + key + ' 通道名不对');
  }
  assert.ok(ch.PUSH_ONLY.indexOf('SUPER.INSTALL_PROGRESS') >= 0,
    'SUPER.INSTALL_PROGRESS 必须登记为 PUSH_ONLY');
});

t('SD7 打开方式偏好的脏数据不会变成任意 appId', () => {
  assert.deepStrictEqual(SuperDropPrefs.normalize(null), {});
  assert.deepStrictEqual(SuperDropPrefs.normalize([]), {});
  assert.deepStrictEqual(SuperDropPrefs.normalize({ code: 'notepad', bad: {}, __proto__: 'x' }),
    { code: 'notepad' });
  const code = FileKind.kindOf('a.py');
  assert.deepStrictEqual(SuperDropPrefs.appIds(code), ['vscode', 'notepad']);
  assert.strictEqual(SuperDropPrefs.isAllowed(code, 'notepad'), true);
  assert.strictEqual(SuperDropPrefs.isAllowed(code, '7zip'), false);
  const changed = SuperDropPrefs.set({ code: 'notepad' }, 'code', 'vscode', 'vscode');
  assert.deepStrictEqual(changed, {}, '选回推荐项时应删除覆盖，避免以后升级推荐软件时被旧值卡住');
});

t('SD8 系统默认与自定义程序只接受合法形状，压缩包不开放自定义主按钮', () => {
  const video = FileKind.kindOf('a.mp4');
  assert.strictEqual(SuperDropPrefs.canChoose(video), true);
  assert.strictEqual(SuperDropPrefs.canChoose(FileKind.kindOf('a.zip')), false,
    '压缩包主按钮必须是解压，不能被自定义程序替换');
  assert.strictEqual(SuperDropPrefs.canChoose(FileKind.kindOf('a.bat')), false,
    '脚本不能通过换程序绕过执行确认');
  assert.strictEqual(SuperDropPrefs.canChoose(FileKind.kindOf('C:\\资料', { isDir: true })), false,
    '文件夹固定用资源管理器打开，设置页不能保存一个卡片永远不用的偏好');

  const custom = SuperDropPrefs.custom('D:\\Apps\\PotPlayerMini64.exe', 'PotPlayer');
  assert.strictEqual(SuperDropPrefs.isCustom(custom), true);
  const map = SuperDropPrefs.set({}, 'video', custom, 'potplayer');
  assert.deepStrictEqual(map.video, custom);
  assert.strictEqual(SuperDropPrefs.isValidFor(video, map.video), true);
  assert.strictEqual(SuperDropPrefs.isValidFor(video, SuperDropPrefs.SYSTEM), true);
  assert.strictEqual(SuperDropPrefs.isValidFor(FileKind.kindOf('a.zip'), custom), false);

  assert.deepStrictEqual(SuperDropPrefs.normalize({
    video: SuperDropPrefs.SYSTEM,
    image: custom,
    bad: { type: 'custom', path: 'relative\\x.exe', name: 'x' },
  }), { video: SuperDropPrefs.SYSTEM, image: custom }, '相对路径与坏对象必须被丢掉');
});

done();
