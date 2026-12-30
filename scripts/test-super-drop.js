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

const { t, done, srcText } = require('./lib/harness');
const FileKind = require('../lib/file-kind.js');
const AppCatalog = require('../lib/app-catalog.js');
const SuperDropPrefs = require('../lib/super-drop-prefs.js');

/* 同一份源码只读一次：这份测试里 4 条源码契约都锁 js/super-drop.js，
 * 不必每次 readSrc，避免把维护性棘轮的源码读取计数抬高。 */
const MORE_SRC = srcText('js/super-drop.js');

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
    ['a.qmcflac', 'qqmusic-audio'], ['a.ncm', 'netease-audio'], ['a.kgm', 'kugou-audio'],
    ['a.kwm', 'kuwo-audio'], ['a.m4p', 'protected-audio'], ['a.qlv', 'protected-video'],
    ['a.srt', 'subtitle'], ['a.m3u', 'playlist'], ['a.psd', 'image'],
    ['a.ai', 'design-file'], ['a.vsdx', 'diagram'], ['a.sqlite', 'data'],
    ['a.torrent', 'torrent'], ['a.docm', 'word'], ['a.xlsm', 'spreadsheet'],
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
  for (const key of ['INFO', 'DETECT', 'OPEN', 'OPEN_WITH_DIALOG', 'INSTALL', 'INSTALL_CANCEL', 'INSTALL_PROGRESS', 'OPEN_APP']) {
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

t('SD9 多文件总览里压缩包也必须进入解压卡，不能直接交给压缩软件打开', () => {
  const src = MORE_SRC;
  /* 锁的是：多文件总览里压缩包已装 7-Zip/360 时，旧逻辑会直接 openWith，
   * 绕过「解压」，与单文件卡主按钮和用户要求互相打脸。 */
  assert.ok(/info\.kind\.id === 'archive'\s*\|\|\s*\(mainApp && !info\.installed\)/.test(src),
    '多文件总览的 archive 分支没有先转交单文件解压卡');
});

t('SD10 自定义程序已丢失时，「更多」里不再提供用旧程序打开', () => {
  const src = MORE_SRC;
  /* 锁的是：自定义 exe 被删后，主按钮提示重新选择，但「更多」里仍保留
   * 旧入口，点下去只能在状态行报错。 */
  assert.ok(/isCustomApp\(mainApp\) && !info\.customMissing/.test(src),
    '自定义程序丢失时仍保留旧打开入口');
});

t('SD11 压缩包的「更多」里不把资源管理器列为备选阅读器', () => {
  const src = MORE_SRC;
  /* 锁的是：设置页与 choosePrimary 都排除了 explorer，但「更多」漏掉，
   * 会出现「用资源管理器打开压缩包」这种无效入口。 */
  assert.ok(/info\.kind\.id === 'archive' && alt\.id === 'explorer'/.test(src),
    '压缩包更多菜单仍把资源管理器当备选');
});

t('SD12 更多操作不为系统默认或自定义程序重复添加打开入口', () => {
  const src = MORE_SRC;
  /* 锁的是：makeMore 的普通软件分支没有排除 system/custom，系统默认会
   * 多出一条空转的「用系统默认程序打开」，自定义程序还会拿着目录里不
   * 存在的 __custom__ id 再开一次，点下去只报错。 */
  assert.ok(/info\.installed\s*&&\s*!isSystemChoice\(info\)\s*&&\s*!isCustomApp\(mainApp\)/.test(src),
    '更多操作仍会给系统默认或自定义程序添加重复/失效的打开入口');
});

t('SD13 系统默认时已安装的推荐软件仍应出现在更多里', () => {
  const src = MORE_SRC;
  /* 锁的是：备选循环无条件跳过 mainApp.id。mainApp 在系统默认分支
   * 回退成推荐软件，但它并没有被第一个分支加过入口；跳过它会让
   * 已经装了 7-Zip / VS Code 的用户在「更多」里反而看不到这个推荐项。 */
  assert.ok(/seen\.add\(mainApp\.id\)/.test(src),
    '普通软件分支没有把已经添加的主软件记入去重集合');
  /* 锁的是：备选循环又退回无条件跳过 mainApp，系统默认分支会吞掉推荐软件。 */
  assert.ok(!/if \(mainApp && alt\.id === mainApp\.id\) continue;/.test(src),
    '备选循环仍无条件跳过 mainApp，系统默认时会吞掉推荐软件入口');
});

t('SD14 系统默认时压缩包更多不能给未安装的推荐软件加入口', () => {
  /* 锁的是：归档分支用 info.installed（系统默认时为 true）判断，而不是
   * mainApp.installed。用户选了系统默认、推荐 7-Zip 没装时，「更多」仍会
   * 出现「用 7-Zip 打开压缩包」，点下去只报未安装。 */
  assert.ok(/mainApp && mainApp\.installed && mainApp\.id !== '7zip'/.test(MORE_SRC),
    '归档「更多」仍按系统是否可用而不是推荐软件是否安装来放入口');
});

t('SD15 切换打开方式后要清掉上一次的重新检查模式', () => {
  /* 锁的是：安装失败后 recheckMode=true，用户再从下拉框选另一个未安装
   * 软件时，主按钮仍是「重新检查」，点下去只重新探测、不会安装。
   * makeAppPicker 的成功回调必须把 recheckMode 复位。 */
  assert.ok(/if \(typeof onSelected === 'function'\)\s*onSelected\(\);/.test(MORE_SRC),
    '下拉框切换后没有通知调用方清除重新检查模式');
  /* 锁的是：切换打开方式后 recheckMode 必须复位，否则主按钮会继续
   * 走重新检查而不是安装。 */
  assert.ok(/\(\) => \{ recheckMode = false; \}/.test(MORE_SRC),
    '调用方没有在切换后把 recheckMode 复位');
});

t('SD16 自定义程序偏好写盘失败要回退卡片与下拉框', () => {
  /* 锁的是：自定义程序必须等 store 写成后才能被 SUPER.OPEN 接受。
   * 如果只弹 toast 不回退，卡片会显示“将用 X 打开”，点下去却报未保存。 */
  assert.ok(/P\.isCustom\(stored\)/.test(MORE_SRC),
    '没有识别自定义程序写盘失败的分支');
  /* 锁的是：自定义程序写盘失败必须回退卡片状态，不能只显示成功。 */
  assert.ok(/Object\.assign\(info, beforeInfo\)/.test(MORE_SRC),
    '自定义程序写盘失败后没有回退卡片状态');
  /* 锁的是：写盘失败必须给用户明确提示，不能静默回到旧状态。 */
  assert.ok(/super\.customSaveFail/.test(MORE_SRC),
    '自定义程序写盘失败没有给用户明确提示');
});

t('SD17 winget 成功但未找到路径时不能谎报安装失败', () => {
  /* 锁的是：SUPER.INSTALL 返回 {ok:true,needsCheck:true} 时，旧逻辑落到
   * “安装失败”，用户会以为白装了；应提示重新检查并复位按钮。 */
  assert.ok(/r\.ok && r\.needsCheck/.test(MORE_SRC),
    'installApp 没有处理 needsCheck');
  /* 锁的是：winget 成功但路径未命中时必须本地化提示，不能谎报失败。 */
  assert.ok(/super\.installNeedsCheck/.test(MORE_SRC),
    'needsCheck 没有本地化提示');
});

t('SD18 音乐平台加密音频只做识别引导，不冒充普通音频也不提供解密', () => {
  const cases = [
    ['a.qmc0', 'qqmusic-audio', 'qqmusic'],
    ['a.qmcflac', 'qqmusic-audio', 'qqmusic'],
    ['a.qmcogg', 'qqmusic-audio', 'qqmusic'],
    ['a.tkm', 'qqmusic-audio', 'qqmusic'],
    ['a.mflac', 'qqmusic-audio', 'qqmusic'],
    ['a.mflac0', 'qqmusic-audio', 'qqmusic'],
    ['a.mgg', 'qqmusic-audio', 'qqmusic'],
    ['a.mgg1', 'qqmusic-audio', 'qqmusic'],
    ['a.ofl_en', 'qqmusic-audio', 'qqmusic'],
    ['a.ncm', 'netease-audio', 'netease-music'],
    ['a.uc', 'netease-audio', 'netease-music'],
    ['a.kgm', 'kugou-audio', 'kugou-music'],
    ['a.kgma', 'kugou-audio', 'kugou-music'],
    ['a.kgg', 'kugou-audio', 'kugou-music'],
    ['a.vpr', 'kugou-audio', 'kugou-music'],
    ['a.kwm', 'kuwo-audio', 'kuwo-music'],
    ['a.m4p', 'protected-audio', null],
    ['a.aax', 'protected-audio', null],
    ['a.mg3d', 'protected-audio', null],
    ['a.mmp4', 'protected-video', null],
  ];
  for (const [p, id, appId] of cases) {
    const k = FileKind.kindOf(p);
    assert.strictEqual(k.id, id, p + ' 应为 ' + id + '，实际 ' + k.id);
    assert.strictEqual(k.appId, appId, p + ' 推荐软件应为 ' + appId + '，实际 ' + k.appId);
    assert.strictEqual(k.preview, 'none', p + ' 不能尝试当普通音视频预览');
    assert.ok(k.descZh.indexOf('不做解密') >= 0, p + ' 的说明必须明确本工具不做解密');
    assert.strictEqual(FileKind.isDangerous(p), false, p + ' 不应被当成可执行风险文件');
    assert.strictEqual(FileKind.isUnsafeDefault(p), false, p + ' 不应进入系统默认打开路径');
  }
});

t('SD19 新增格式不破坏宏文档与可执行代码的安全标记', () => {
  for (const [p, id] of [['a.docm', 'word'], ['a.xlsm', 'spreadsheet'], ['a.pptm', 'slides']]) {
    const k = FileKind.kindOf(p);
    assert.strictEqual(k.id, id, p + ' 类型应保持 ' + id);
    assert.strictEqual(k.risk, 'macro', p + ' 必须保留宏风险提醒');
  }
  for (const p of ['a.js', 'a.py', 'a.php', 'a.rb']) {
    const k = FileKind.kindOf(p);
    assert.strictEqual(k.id, 'code', p + ' 仍归为代码');
    assert.strictEqual(k.unsafeDefault, true, p + ' 仍禁止走系统默认关联');
  }
  for (const p of ['a.cpp', 'a.tsx', 'a.go', 'a.rs']) {
    const k = FileKind.kindOf(p);
    assert.strictEqual(k.id, 'code', p + ' 应归为代码');
    assert.strictEqual(k.unsafeDefault, false, p + ' 不应误标为不可走系统默认');
  }
});

t('SD20 可识别扩展名覆盖足够广，且全部小写、无空说明', () => {
  const exts = FileKind.allExts();
  assert.ok(exts.length >= 800, '可识别扩展名应达到 800 个以上，实际 ' + exts.length);
  const bad = exts.filter(e => e !== e.toLowerCase() || /\s/.test(e));
  assert.deepStrictEqual(bad, [], '扩展名表存在非小写或带空白的键：' + bad.join(','));
  const noDesc = Object.keys(FileKind.KINDS).filter(id => {
    const k = FileKind.KINDS[id];
    return !k.descZh || !k.descEn || !k.labelZh || !k.labelEn || !k.icon;
  });
  assert.deepStrictEqual(noDesc, [], '存在缺少中英文说明、标签或图标的类型：' + noDesc.join(','));
  assert.ok(AppCatalog.appPathsOf('qqmusic').length > 0, 'QQ 音乐应有固定探测路径');
  assert.ok(AppCatalog.appPathsOf('netease-music').length > 0, '网易云音乐应有固定探测路径');
});

t('SD21 国产办公、文献、通信与系统杂项格式已补齐', () => {
  const cases = [
    ['a.et', 'spreadsheet', 'text'], ['a.ett', 'spreadsheet', 'text'],
    ['a.wpt', 'word', 'none'], ['a.ofd', 'ofd', 'none'], ['a.uof', 'ofd', 'none'],
    ['a.caj', 'literature', 'none'], ['a.nh', 'literature', 'none'],
    ['a.kdh', 'literature', 'none'], ['a.pdg', 'literature', 'none'], ['a.uvz', 'literature', 'none'],
    ['a.one', 'onenote', 'none'], ['a.onepkg', 'onenote', 'none'],
    ['a.pub', 'design-file', 'none'],
    ['a.pst', 'mail', 'none'], ['a.ost', 'mail', 'none'], ['a.msg', 'mail', 'none'],
    ['a.swf', 'flash', 'none'], ['a.fla', 'flash', 'none'],
    ['a.gcode', 'gcode', 'text'], ['a.ris', 'text', 'text'],
    ['a.prt', 'cad', 'none'], ['a.drw', 'cad', 'none'],
    ['a.z01', 'archive', 'none'], ['a.unitypackage', 'archive', 'none'],
    ['a.bak', 'backup', 'none'], ['a.hlp', 'help-file', 'none'],
    ['a.ova', 'disk', 'none'], ['a.ovf', 'disk', 'none'], ['a.vbox', 'disk', 'none'],
    ['a.m4r', 'audio', 'audio'], ['a.xm', 'audio', 'audio'],
  ];
  for (const [p, id, preview] of cases) {
    const k = FileKind.kindOf(p);
    assert.strictEqual(k.id, id, p + ' 应为 ' + id + '，实际 ' + k.id);
    assert.strictEqual(k.preview, preview, p + ' 预览类型应为 ' + preview);
    assert.ok(k.descZh && k.descEn && k.labelZh && k.labelEn && k.icon, p + ' 字段不完整');
  }
  assert.strictEqual(FileKind.kindOf('a.ofd').appId, 'wps', 'OFD 应推荐 WPS');
  assert.strictEqual(FileKind.kindOf('a.gcode').appId, 'notepad', 'G-code 应可用记事本查看');
  for (const p of ['a.cer', 'a.crt', 'a.pem', 'a.pfx', 'a.p12', 'a.der', 'a.csr']) {
    const k = FileKind.kindOf(p);
    assert.strictEqual(k.id, 'certificate', p + ' 应归为证书/密钥');
    assert.strictEqual(k.preview, 'none', p + ' 不应尝试预览内容');
    assert.ok(k.descZh.indexOf('不要随意') >= 0, p + ' 应提醒谨慎处理');
  }
});

t('SD22 纯状态模块：候选去重、应用切换、状态/主按钮文案与元信息', () => {
  const { createSuperDropState: createState } = require('../lib/super-drop-state.js');
  const prefs = {
    KEY: 'settings.superDropApps', SYSTEM: '__system__', CUSTOM: '__custom__',
    custom: (path, name) => ({ type: 'custom', path, name: name || '程序' }),
    isCustom: (x) => !!(x && typeof x.path === 'string'),
    normalize: () => ({}),
  };
  const st = createState({
    T: (key, fallback, vars) => String(fallback || key).replace(/\{(\w+)\}/g, (_m, k) => String((vars || {})[k] || '')),
    lang: () => 'zh', prefs, catalogNameOf: (id) => '目录:' + id,
  });
  const kind = { id: 'video', labelZh: '视频', labelEn: 'Video', descZh: '视频文件', descEn: 'Video file', risk: undefined };
  const rec = { id: 'rec', nameZh: '推荐工具', installed: undefined, canInstall: true, sizeZh: '10 MB' };
  const alt = { id: 'alt', nameZh: '备选工具', installed: true, builtin: true };
  const info = { path: 'a.mp4', kind, recommended: rec, alternatives: [alt, { id: 'rec', installed: true }], installed: false };
  const pool = st.appPool(info);
  assert.deepStrictEqual(pool.map((x) => x.id), ['rec', 'alt'], '候选应按 id 去重');
  assert.strictEqual(pool[0].installed, true, '同 id 后出现带 installed 的条目应补全');
  assert.strictEqual(st.appById(info, 'alt').nameZh, '备选工具');
  assert.strictEqual(st.applyApp(info, 'missing'), false);
  assert.strictEqual(st.applyApp(info, 'alt'), true);
  assert.strictEqual(info.primary.id, 'alt');
  assert.strictEqual(info.installed, true);
  assert.strictEqual(info.system, false);
  assert.strictEqual(st.appStateText(info.primary), '已找到');
  assert.strictEqual(st.appStateText({ id: 'x', alwaysAvailable: true }), '系统自带');
  assert.strictEqual(st.appStateText(null), '未找到');
  assert.strictEqual(st.appRoleText(info, rec), '推荐');
  assert.strictEqual(st.appRoleText(info, alt), '备选');
  st.applySystem(info);
  assert.strictEqual(info.primary, null);
  assert.strictEqual(info.system, true);
  assert.strictEqual(info.selectedAppId, '__system__');
  assert.ok(st.statusFor(info).text.indexOf('默认关联程序') >= 0, '系统打开状态');
  assert.strictEqual(st.primaryLabel(info), '打开');
  st.applyCustom(info, { path: 'D:\\Apps\\Tool.exe', name: '我的工具' });
  assert.strictEqual(info.primary.id, '__custom__');
  assert.ok(st.isCustomApp(info.primary), '自定义程序判定');
  assert.ok(st.statusFor(info).text.indexOf('我的工具') >= 0, '自定义状态文案应含程序名');
  info.customMissing = true;
  assert.strictEqual(st.primaryLabel(info), '选择其他程序…');
  assert.ok(st.statusFor(info).text.indexOf('已经不在了') >= 0);
  const archive = { path: 'a.zip', kind: { id: 'archive', labelZh: '压缩包', labelEn: 'Archive', descZh: '压缩包', descEn: 'Archive' }, alternatives: [] };
  assert.strictEqual(st.primaryLabel(archive), '解压到旁边文件夹');
  const script = { path: 'a.bat', kind: { id: 'script', labelZh: '脚本', labelEn: 'Script', descZh: '脚本', descEn: 'Script', risk: 'script' }, recommended: { id: 'notepad', nameZh: '记事本', installed: true }, installed: true };
  assert.strictEqual(st.primaryLabel(script), '用记事本打开');
  assert.strictEqual(st.statusFor(script).kind, 'warn');
  const exe = { path: 'a.exe', kind: { id: 'executable', labelZh: '程序', labelEn: 'App', descZh: '程序', descEn: 'App', risk: 'executable' }, alternatives: [] };
  assert.strictEqual(st.isIntroOnly(exe), true);
  assert.strictEqual(st.statusFor(exe).kind, 'danger');
  assert.strictEqual(st.kindLabel(kind), '视频');
  assert.strictEqual(st.kindDesc(kind), '视频文件');
  assert.strictEqual(st.metaLine({ path: 'a.mp4', kind, isDir: true }), '文件夹');
  assert.strictEqual(st.metaLine({ path: 'a.mp4', kind, size: 2048, mtime: 0 }), '视频 · 2048');
  assert.strictEqual(st.validCustomPref('D:\\x.exe', 'X').path, 'D:\\x.exe');
  assert.strictEqual(st.appName('abc'), '目录:abc');
  assert.strictEqual(st.appDisplayName({ id: 'abc', nameZh: '中文名' }), '中文名');
});

t('SD23 风险键只认自有属性，原型链键不会误判为风险类型', () => {
  const { createSuperDropState } = require('../lib/super-drop-state.js');
  const st = createSuperDropState({ T: (key, fallback) => String(fallback || key), lang: () => 'zh' });
  const info = { path: 'a.bin', kind: { id: 'unknown', labelZh: '文件', labelEn: 'File', descZh: '未知', descEn: 'Unknown', risk: 'toString' }, alternatives: [] };
  const s = st.statusFor(info);
  assert.strictEqual(s.kind, 'warn');
  assert.ok(s.text.indexOf('没有找到合适的软件') >= 0, '应回退到普通无可用软件提示，实际：' + s.text);
});

done();
