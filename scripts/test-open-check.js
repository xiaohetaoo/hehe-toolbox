'use strict';
/* 常见格式打开检查的纯逻辑：主按钮选择与体检结果。
 *
 * ============ 锁的是哪几类事故 ============
 *   ① 检查页说「能直接打开」，拖入后却提示安装 —— 两套判断漂移；
 *   ② 推荐软件没装、但 VLC/WPS 已装时仍推荐下载 —— 小白被迫多装一个；
 *   ③ 压缩包把「资源管理器」提为主按钮 —— 点下去只是打开默认关联；
 *   ④ 脚本因为装了 VS Code 就换掉记事本 —— 主按钮变成可能执行脚本；
 *   ⑤ 12 种格式里混进重复扩展名，或 summary 与行数对不上。
 *
 * 只用真实 FileKind / AppCatalog + 注入的检测表，不碰 fs、不启动 Electron。
 */
const assert = require('assert');

const { t, done } = require('./lib/harness');
const OpenCheck = require('../lib/open-check.js');
const FileKind = require('../lib/file-kind.js');
const AppCatalog = require('../lib/app-catalog.js');

const deps = { kindOf: FileKind.kindOf, appOf: AppCatalog.get };

t('OC1 格式表覆盖常见类型，扩展名不重复', () => {
  assert.strictEqual(OpenCheck.FORMATS.length, 12, '格式表应固定为 12 类，实际：' + OpenCheck.FORMATS.length);
  const ids = new Set();
  const exts = new Set();
  for (const f of OpenCheck.FORMATS) {
    assert.ok(!ids.has(f.id), '重复格式 id：' + f.id);
    ids.add(f.id);
    assert.ok(OpenCheck.GROUPS.indexOf(f.group) >= 0, f.id + ' 的分组不在 GROUPS 里：' + f.group);
    assert.ok(f.exts.length >= 1, f.id + ' 没有扩展名');
    for (const e of f.exts) {
      assert.ok(!exts.has(e), '扩展名重复：' + e);
      exts.add(e);
      assert.strictEqual(FileKind.kindOf('demo.' + e).id, f.kindId,
        f.id + ' 的代表扩展名 ' + e + ' 映射到了错误的类型');
    }
  }
});

t('OC2 推荐软件已安装时直接用它', () => {
  const kind = FileKind.kindOf('a.pdf');
  const choice = OpenCheck.choosePrimary(kind, { edge: 'C:\\Edge\\msedge.exe' }, AppCatalog.get);
  assert.strictEqual(choice.primaryId, 'edge');
  assert.strictEqual(choice.installed, true);
  assert.strictEqual(choice.alternative, false);
});

t('OC3 推荐软件没装、备选已装时用备选（VLC 替代 PotPlayer）', () => {
  const kind = FileKind.kindOf('a.mp4');
  const choice = OpenCheck.choosePrimary(kind, { vlc: 'C:\\VLC\\vlc.exe' }, AppCatalog.get);
  assert.strictEqual(choice.recommendedId, 'potplayer');
  assert.strictEqual(choice.primaryId, 'vlc');
  assert.strictEqual(choice.installed, true);
  assert.strictEqual(choice.alternative, true);
});

t('OC4 压缩包不把资源管理器当阅读器', () => {
  const kind = FileKind.kindOf('a.zip');
  const choice = OpenCheck.choosePrimary(kind, { explorer: 'C:\\Windows\\explorer.exe' }, AppCatalog.get);
  assert.strictEqual(choice.primaryId, '7zip', '没有 7-Zip 时主按钮仍应是推荐软件，而不是 Explorer');
  assert.strictEqual(choice.installed, false);
});

t('OC5 脚本装了 VS Code 也不换掉记事本；程序没有推荐软件', () => {
  const script = FileKind.kindOf('a.bat');
  const c1 = OpenCheck.choosePrimary(script, { vscode: 'C:\\VS Code\\Code.exe' }, AppCatalog.get);
  assert.strictEqual(c1.primaryId, 'notepad');
  /* 记事本是 Windows 固定能力，不能因为固定 exe 路径没命中就报“未安装”；
   * 主进程对 notepad 走 spawn notepad.exe，不会把 .bat 交给关联程序执行。 */
  assert.strictEqual(c1.installed, true, '记事本应被视为系统可用');
  assert.strictEqual(c1.alternative, false);

  const exe = FileKind.kindOf('a.exe');
  const c2 = OpenCheck.choosePrimary(exe, { vscode: 'C:\\VS Code\\Code.exe' }, AppCatalog.get);
  assert.strictEqual(c2.primaryId, null);
  assert.strictEqual(c2.installed, false);
});

t('OC5b Python 代码在没有 VS Code 时回退到记事本，而不是建议安装', () => {
  const code = FileKind.kindOf('a.py');
  const choice = OpenCheck.choosePrimary(code, {}, AppCatalog.get);
  assert.strictEqual(choice.primaryId, 'notepad');
  assert.strictEqual(choice.installed, true);
  assert.strictEqual(choice.alternative, true);
});

t('OC5c 可执行代码不把系统默认当安全主按钮', () => {
  /* .js/.py 的 Windows 关联可能是 WSH/Python；设置里即使存了系统默认，
   * 主按钮也必须回退到编辑器，不能把解释器执行包装成「打开」。 */
  const js = FileKind.kindOf('a.js');
  const c1 = OpenCheck.choosePrimary(js, {}, AppCatalog.get, { code: '__system__' });
  assert.strictEqual(c1.system, false, 'JavaScript 不能走系统默认');
  assert.strictEqual(c1.primaryId, 'notepad');
  const py = FileKind.kindOf('a.py');
  const c2 = OpenCheck.choosePrimary(py, { vscode: 'C:\\VS Code\\Code.exe' }, AppCatalog.get, { code: '__system__' });
  assert.strictEqual(c2.system, false, 'Python 不能走系统默认');
  assert.strictEqual(c2.primaryId, 'vscode');
  /* 检查页的“代码文件”行也必须用可执行代码做代表，不能拿 json 掩盖
   * JS/Python 的系统关联风险；否则页面写“系统默认”，拖入却回退编辑器。 */
  const report = OpenCheck.report({}, deps, { code: '__system__' });
  const codeRow = report.rows.find((row) => row.id === 'code');
  assert.strictEqual(codeRow.system, false, '检查页代码行不能显示系统默认');
  assert.strictEqual(codeRow.status, 'ok', '检查页代码行应显示编辑器可直接打开');
});

t('OC6 体检结果的 summary 与行数一致，状态只会是五种之一', () => {
  const r = OpenCheck.report({}, deps);
  assert.strictEqual(r.rows.length, OpenCheck.FORMATS.length);
  assert.strictEqual(r.summary.total, r.rows.length);
  const sum = r.summary.ready + r.summary.default + r.summary.install
    + r.summary.manual + r.summary.unknown;
  assert.strictEqual(sum, r.summary.total, 'summary 各项之和与 total 不一致');
  for (const row of r.rows) {
    assert.ok(['ok', 'default', 'install', 'manual', 'unknown'].indexOf(row.status) >= 0,
      row.id + ' 的状态非法：' + row.status);
    assert.ok(row.labelZh && row.labelEn, row.id + ' 缺中英文标签');
    assert.ok(row.exts.length >= 1, row.id + ' 缺扩展名');
  }
});

t('OC7 空检测表下：系统自带走系统默认，压缩包内置解压，其余建议安装', () => {
  const r = OpenCheck.report({}, deps);
  const byId = Object.fromEntries(r.rows.map((x) => [x.id, x]));
  assert.strictEqual(byId.word.status, 'default', 'Word 没有 winget，系统自带应走默认');
  assert.strictEqual(byId.text.status, 'ok', '记事本是 Windows 固定能力，应显示可直接打开');
  assert.strictEqual(byId.code.status, 'ok', 'Python/代码在没有 VS Code 时应回退到记事本');
  assert.strictEqual(byId.pdf.status, 'install', 'Edge 在目录里有 wingetId，应建议安装');
  assert.strictEqual(byId.video.status, 'install', 'PotPlayer 未装应建议安装');
  assert.strictEqual(byId.archive.status, 'ok', '压缩包用内置解压，不应因未装 7-Zip 报安装');
  assert.strictEqual(byId.archive.builtinArchive, true, '压缩包行要标记内置解压，界面才能写准文案');
});

t('OC8 装了 Edge / 7-Zip / 记事本后，对应格式变成可直接打开', () => {
  const r = OpenCheck.report({
    edge: 'C:\\Edge\\msedge.exe',
    '7zip': 'C:\\7-Zip\\7z.exe',
    notepad: 'C:\\Windows\\notepad.exe',
  }, deps);
  const byId = Object.fromEntries(r.rows.map((x) => [x.id, x]));
  assert.strictEqual(byId.pdf.status, 'ok');
  assert.strictEqual(byId.vector.status, 'ok');
  assert.strictEqual(byId.archive.status, 'ok');
  assert.strictEqual(byId.text.status, 'ok');
  assert.strictEqual(byId.word.status, 'default', 'Word 仍未检测到，应保持系统默认');
});

t('OC9 report 缺依赖时立刻报错，不静默画空表', () => {
  assert.throws(() => OpenCheck.report({}, {}), /kindOf|appOf/);
});

t('OC10 图片没装 Honeyview 时用系统自带照片，不谎报“需要安装”', () => {
  const kind = FileKind.kindOf('a.png');
  const choice = OpenCheck.choosePrimary(kind, {}, AppCatalog.get);
  assert.strictEqual(choice.recommendedId, 'honeyview');
  assert.strictEqual(choice.primaryId, 'photos', 'Windows 照片是系统自带，应作为可用的备选');
  assert.strictEqual(choice.installed, true);
  assert.strictEqual(choice.alternative, true);

  const r = OpenCheck.report({}, deps);
  const image = r.rows.find((x) => x.id === 'image');
  assert.strictEqual(image.status, 'ok', '图片格式应显示已就绪，而不是建议安装');
  assert.strictEqual(image.alwaysAvailable, true, '报告要标记这是系统自带程序，文案才能写准');
});

t('OC11 用户显式选的打开方式优先，但不越过安全边界', () => {
  const code = FileKind.kindOf('a.py');
  /* 设置页选了记事本：即使 VSCode 没装，也应按用户选择用记事本。 */
  const pickedNotepad = OpenCheck.choosePrimary(code, { notepad: 'C:\\Windows\\notepad.exe' },
    AppCatalog.get, { code: 'notepad' });
  assert.strictEqual(pickedNotepad.primaryId, 'notepad');
  assert.strictEqual(pickedNotepad.installed, true);
  assert.strictEqual(pickedNotepad.alternative, true);

  /* 用户选了未安装的 VSCode：卡片要提示安装，而不是偷偷换成记事本。 */
  const pickedMissing = OpenCheck.choosePrimary(code, { notepad: 'C:\\Windows\\notepad.exe' },
    AppCatalog.get, { code: 'vscode' });
  assert.strictEqual(pickedMissing.primaryId, 'vscode');
  assert.strictEqual(pickedMissing.installed, false);

  /* 脚本即使用户选了 VSCode，也必须保持记事本，避免主按钮变成执行脚本。 */
  const script = FileKind.kindOf('a.bat');
  const pickedScript = OpenCheck.choosePrimary(script, { vscode: 'C:\\Code.exe' },
    AppCatalog.get, { script: 'vscode' });
  assert.strictEqual(pickedScript.primaryId, 'notepad');
  assert.strictEqual(pickedScript.installed, true, '记事本是系统固定能力');

  /* 压缩包不能把资源管理器当解压软件。 */
  const archive = FileKind.kindOf('a.zip');
  const pickedArchive = OpenCheck.choosePrimary(archive, { explorer: 'C:\\Windows\\explorer.exe' },
    AppCatalog.get, { archive: 'explorer' });
  assert.strictEqual(pickedArchive.primaryId, '7zip');
  assert.strictEqual(pickedArchive.installed, false);

  /* 旧配置里即使存了 360zip，也不能把压缩包主按钮改成它；
   * 压缩包的主按钮永远是内置解压，第三方软件只作为「更多」入口。 */
  const pickedArchiveApp = OpenCheck.choosePrimary(archive, {}, AppCatalog.get,
    { archive: '360zip' });
  assert.strictEqual(pickedArchiveApp.primaryId, '7zip');
  assert.strictEqual(pickedArchiveApp.installed, false);
});

t('OC12 系统默认与自定义程序只对允许的格式生效', () => {
  const video = FileKind.kindOf('a.mp4');
  const sys = OpenCheck.choosePrimary(video, {}, AppCatalog.get, { video: '__system__' });
  assert.strictEqual(sys.system, true);
  assert.strictEqual(sys.primaryId, null);
  assert.strictEqual(sys.installed, true);

  const custom = OpenCheck.choosePrimary(video, {}, AppCatalog.get, {
    video: { type: 'custom', path: 'D:\\Apps\\vlc.exe', name: 'VLC' },
  });
  assert.strictEqual(custom.system, false);
  assert.ok(custom.custom && custom.custom.path === 'D:\\Apps\\vlc.exe');

  const archive = FileKind.kindOf('a.zip');
  const archiveCustom = OpenCheck.choosePrimary(archive, {}, AppCatalog.get, {
    archive: { type: 'custom', path: 'D:\\Apps\\7zFM.exe', name: '7-Zip' },
  });
  assert.strictEqual(archiveCustom.custom, null, '压缩包不能被自定义程序替换主按钮');
  assert.strictEqual(archiveCustom.primaryId, '7zip');

  const script = FileKind.kindOf('a.bat');
  const scriptSys = OpenCheck.choosePrimary(script, {}, AppCatalog.get, { script: '__system__' });
  assert.strictEqual(scriptSys.system, false, '脚本不能走系统默认（默认动作会执行）');
});

t('OC13 自定义程序已丢失时报告“需重新选择”，不谎报已就绪', () => {
  const preferred = { pdf: { type: 'custom', path: 'D:\\Apps\\gone.exe', name: '已删除的阅读器' } };
  const r = OpenCheck.report({ edge: 'C:\\Edge\\msedge.exe' }, deps, preferred, {
    missingCustom: { pdf: true },
  });
  const pdf = r.rows.find((x) => x.id === 'pdf');
  assert.strictEqual(pdf.status, 'manual');
  assert.strictEqual(pdf.customMissing, true);
  assert.strictEqual(pdf.appId, null, '丢失的自定义程序不应再作为主按钮');
  assert.strictEqual(pdf.custom && pdf.custom.path, 'D:\\Apps\\gone.exe');
  assert.strictEqual(r.summary.manual, 1);
});

done();
