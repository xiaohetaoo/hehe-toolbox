'use strict';
/* 从 zip 里抽出 app.asar，用 asar 包读源码，验证「修复真的进了产物」。
 *
 * 【为什么需要这个脚本】
 * 发布最容易犯的错误不是代码写错，而是**发了旧包**：源码改了、测试全绿，
 * 但 dist 是上一次构建的产物。只看文件时间戳不够（时钟、拷贝都可能骗人），
 * 唯一可靠的验证是拆开包看里面的代码。
 *
 * 【用法】node scripts/verify-fixes-in-package.js [版本号]
 * 版本号缺省取 package.json 的 version，据此定位 dist 里的 zip。
 *
 * 【历史】
 * v0.8.3 首次写这个脚本（当时硬编码版本号与 6 个修复）。
 * v0.8.4 起改成按版本自动定位，并把两代的检查项都保留在表里 ——
 * 旧版本的包仍可用 `node scripts/verify-fixes-in-package.js 0.8.3` 校验。
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
/* 【7z 的选择顺序：系统 7-Zip 优先】
 * 7zip-bin 的 7za.exe 会被 360 等安全软件拦（解压时报「拒绝访问」，
 * 2026-11-21 实测，与打包拦截是同一类；见交接文档坑 11），系统自装的
 * 7z.exe 不在拦截名单里。两个都试，谁在用谁。 */
function findSevenZip() {
  const cands = [
    'C:\\Program Files\\7-Zip\\7z.exe',
    path.join(ROOT, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe'),
  ];
  for (const c of cands) if (fs.existsSync(c)) return c;
  throw new Error('找不到 7z：请安装 7-Zip 或 npm install 7zip-bin');
}
const Z7 = findSevenZip();

const version = process.argv[2] || require(path.join(ROOT, 'package.json')).version;
const ZIP = path.join(ROOT, 'dist', 'hehe-toolbox-' + version + '-win-x64.zip');
if (!fs.existsSync(ZIP)) {
  console.log('找不到产物：' + ZIP);
  process.exit(1);
}

/* 每个版本的检查项：[文件, 说明, 判据]。
 * 判据一律是「某段代码形态是否存在」—— 这是唯一能从产物里验证的东西。 */
const CHECKS_BY_VERSION = {
  /* v0.15.4：R491–R494 文件安全修复、启动装配协调、Node 巨型模块拆分、超级拖拽状态抽离与覆盖率口径修正。 */
  '0.15.4': [
    ['main.js', 'R493 启动装配队列与首页可交互门闩随包携带',
      (s2) => /createStartupDefer/.test(s2) && /createHomeInteractiveGate/.test(s2) && /require\('\.\/main\/startup-defer'\)/.test(s2)],
    ['lib/path-guard.js', 'R491 盘符根目录保护与家目录子项放行修复随包携带',
      (s2) => /function volumeRootProtected\(p\)/.test(s2) && /VOLUME_ROOT/.test(s2)],
    ['lib/super-drop-state.js', 'R494 超级拖拽纯状态模块与风险类型自有属性校验随包携带',
      (s2) => /function createSuperDropState\(deps\)/.test(s2) && /hasOwnProperty\.call\(riskMap, risk\)/.test(s2)],
    ['lib/settings-deps-helpers.js', 'R493 设置依赖纯函数拆分模块随包携带',
      (s2) => /SettingsDepsHelpers/.test(s2) && /function sdKindData\(/.test(s2)],
    ['ipc/media-convert-args.js', 'R491/R492 转码参数拆分与 MP4 faststart 随包携带',
      (s2) => /exports\.createConvertArgs = createConvertArgs/.test(s2) && /\+faststart/.test(s2)],
  ],

  /* v0.15.3：R488–R490 发版流程并行化、包体裁剪与按需加载、设置页拆分、启动依赖懒加载。 */
  '0.15.3': [
    ['main.js', 'R490 启动依赖 windowSecurity 与 bootSnapshot 改为按需加载',
      (s2) => /windowSecurity = lazyModule\(/.test(s2) && /bootSnapshot = lazyModule\(/.test(s2)],
    ['lib/settings-panel-history.js', 'R489 关于页更新历史弹窗拆分为独立模块随包携带',
      (s2) => /SettingsPanelHistory/.test(s2) && /openUpdateHistory/.test(s2)],
    ['lib/settings-deps-apps.js', 'R489 超级拖拽格式卡固定/备选软件行拆分为独立模块随包携带',
      (s2) => /SettingsDepsApps/.test(s2) && /appendFixedApps/.test(s2) && /appendArchiveApps/.test(s2)],
    ['js/vendor-loader.js', 'R489 OpenCC/jsQR 不再在窗口 load 后自动预取，保留显式 prefetch',
      (s2) => /prefetch/.test(s2) && /w\.Vendor = \{ ensure, prefetch/.test(s2) && !/addEventListener\('load'/.test(s2)],
  ],

  /* v0.15.2：R462–R486 体验细节、超级拖拽 41 类 916 扩展名、需求词推荐与安装闭环、运行时 TS 全链路收口。 */
  '0.15.2': [
    ['js/tool-manifest.js', 'R486 工具清单 120 项由 TS 源编译且保持紧凑格式',
      (s2) => s2.includes('window.TOOL_MANIFEST = [') && (s2.match(/"file":"js\/tools\//g) || []).length === 120 && /"id":"app-library"/.test(s2)],
    ['js/i18n-dict.js', 'R486 中英词典由 TS 源编译且包含双栏转换新增词条',
      (s2) => /'pane\.sample':/.test(s2) && /'pane\.save':/.test(s2) && /'pane\.chars':/.test(s2)],
    ['lib/intent-catalog.js', 'R470 需求词目录随包携带（人声分离→UVR 等 14 类）',
      (s2) => /exports\.INTENTS = \[/.test(s2) && /人声分离/.test(s2) && /appId: 'uvr'/.test(s2) && /exports\.search = search/.test(s2)],
    ['lib/app-installer.js', 'R470 官方直下安装器随包携带（域名白名单与 SHA-256 校验）',
      (s2) => /exports\.installFromOfficial = installFromOfficial/.test(s2) && /'github\.com'/.test(s2) && /sha256/.test(s2)],
    ['lib/file-kind.js', 'R468/R469 超级拖拽扩展到 41 类（QQ 音乐加密音频、OFD/CAJ 文献等）',
      (s2) => /qmcflac/.test(s2) && /ofd: \{/.test(s2) && /CAJViewer/.test(s2)],
    ['ipc/file-actions.js', 'R470 超级拖拽安装 IPC 已接入目录安装器与 winget 判定',
      (s2) => /require\("\.\.\/lib\/app-installer"\)/.test(s2) && /wingetId/.test(s2) && /installFromOfficial|installFromWinget/.test(s2)],
    ['js/ui-pane.js', 'R462 公共双栏布局与自动聚焦拆分为独立模块随包携带',
      (s2) => /function convertLayout\(/.test(s2) && /function focusToolInput\(/.test(s2) && /ui\.convertLayout = convertLayout/.test(s2)],
    ['js/tools/convert.js', 'R462 科学计算器历史清洗与并发合并已接线',
      (s2) => /function sanitizeCalcHistory\(/.test(s2) && /sanitizeCalcHistory\(\[\.\.\.history/.test(s2)],
    ['js/intent-ui.js', 'R470 需求词推荐卡与安装/指南按钮渲染随包携带',
      (s2) => /window\.IntentUI = \{/.test(s2) && /function buildIntentCard\(/.test(s2)],
  ],

  /* v0.15.1：R457 七项体验优化（参数记忆/最近目录/统一结果条/任务栏反馈/首页置顶/设置恢复默认/输入预检）、
   * R458 节日未来 30 天逐日推进修复、R459 转换/文本/错误提示缺陷修复、R460 首页最近使用胶囊改为
   * 打开与菜单两颗同级原生按钮消除 nested-interactive 并补 axe 门禁。 */
  '0.15.1': [
    ['js/tool-params.js', 'R457 工具参数记忆独立模块随包携带',
      (s2) => /w\.ToolParams = \{ remember \}/.test(s2) && /app\.paramsRestored/.test(s2)],
    ['js/recent-dirs.js', 'R457 文件选择器最近目录记忆模块随包携带',
      (s2) => /w\.RecentDirs = \{/.test(s2) && /prepareOpen/.test(s2) && /rememberResult/.test(s2)],
    ['js/result-actions.js', 'R457 统一结果操作条模块随包携带',
      (s2) => /w\.ResultActions = \{/.test(s2) && /success\(page, opts\)/.test(s2) && /failure\(page, opts\)/.test(s2)],
    ['lib/settings-feedback.js', 'R457 设置行内保存反馈与热键回滚助手随包携带',
      (s2) => /function createFeedback/.test(s2) && /function createHotkeyApplier/.test(s2)],
    ['js/tools/file-tools.js', 'R457 文件工具完成/失败结果条已接线（结果条调用为真实参数形态）',
      (s2) => /window\.ResultActions\?\.success\(page, \{ outputs: \[out\] \}\)/.test(s2) && /window\.ResultActions\?\.failure\(page, \{ error: window\.api\.errText\(e\) \}\)/.test(s2)],
    ['js/tools/hash.js', 'R457 哈希工具期望校验值自动比对',
      (s2) => /function readExpected/.test(s2) && /function renderMatch/.test(s2) && /✓ 校验一致/.test(s2)],
    ['js/tools/convert.js', 'R459 时间戳两张卡片结果隔离、温度默认 °C → °F',
      (s2) => /const dateOut = h\('input'/.test(s2) && /const tsEcho = h\('span'/.test(s2) && /fromSel\.value = '°C'; toSel\.value = '°F'/.test(s2)],
    ['lib/holidays.js', 'R458 未来 30 天逐日推进 nextDays 按真实公历进位',
      (s2) => /function nextDays\(base, horizon\)/.test(s2) && /t\.setUTCFullYear\(y, m - 1, d \+ i\)/.test(s2)],
    ['js/tools/festival.js', 'R458 节日与纪念日列表改用 Holidays.nextDays(date, 30)',
      (s2) => /Holidays\.nextDays\(date, 30\)/.test(s2) && !/new Date\(startIdx \+ i\)/.test(s2)],
    ['js/tools/text-tools.js', 'R459 文本批量处理编辑输入后清旧结果，简繁方向按钮有选中态',
      (s2) => /paintMode\(\)/.test(s2) && /aria-pressed/.test(s2) && /hasResult = false;/.test(s2)],
    ['js/app-views.js', 'R460 首页最近使用胶囊改为两颗同级原生按钮（无嵌套交互）',
      (s2) => /class: 'recent-open'/.test(s2) && /class: 'recent-more'/.test(s2) && !/makeButtonLike\(chip/.test(s2)],
    ['css/app/03-cards-home.css', 'R460 最近使用胶囊与原生按钮样式（recent-open / recent-more）',
      (s2) => /\.recent-open\s*\{/.test(s2) && /\.recent-more\s*\{/.test(s2) && /\.recent-chip\.pinned/.test(s2)],
    ['lib/boot-snapshot.js', 'R457 启动快照携带置顶最近列表 recentsPinned',
      (s2) => /recentsPinned: arrayOr/.test(s2) && /recents: arrayOr/.test(s2)],
    ['main/ipc-register.js', 'R457 任务栏反馈通道 app:task-feedback 已注册',
      (s2) => /applyTaskFeedback/.test(s2) && /APP\.TASK_FEEDBACK/.test(s2)],
    ['dist-renderer/core.min.js', 'R465 核心包携带中文词典拆分标记且不含英文全量词典',
      (s2) => s2.includes('zhSplit') && !s2.includes('HeHe Toolbox')],
    ['dist-renderer/i18n-zh-extra.js', 'R465 中文词典按需补充分片随包携带',
      (s2) => s2.includes('zhComplete') && /I18N_DICT/.test(s2)],
    ['js/lazy-libs.js', 'R465 懒加载器在懒脚本执行前等待中文词典补全',
      (s2) => /ensureZh\(\)/.test(s2)],
  ],
  /* v0.15.0：主窗先建再并行装配 IPC、首屏快照合并语言与健康检查、五条高风险链路
   * 统一状态机接入运行路径、fs-ops/media-ffmpeg 按子系统拆分、目录搬家空目录清理修复。 */
  '0.15.0': [
    ['main.js', '主窗创建后并行装配 IPC 与提前切换 userData',
      (s2) => /function finishMainSetup/.test(s2) && /afterWindowCreated:\s*finishMainSetup/.test(s2)
        && /app\.setPath\('userData',\s*process\.env\.HEHE_TEST_DATA\)/.test(s2)],
    ['lib/boot-snapshot.js', '首屏快照携带语言与存储健康状态，省两次串行 IPC',
      (s2) => /const rawLang = get\('settings\.lang', null\)/.test(s2) && /const health =/.test(s2)
        && /\blang,/.test(s2) && /\bhealth,/.test(s2)],
    ['lib/flow-state.js', '五条高风险链路统一状态机模块随包携带',
      (s2) => /async function withFlow/.test(s2) && /FLOW_SPECS/.test(s2)
        && /card-drag/.test(s2) && /archive-extract/.test(s2) && /auto-update/.test(s2)],
    ['js/card-drag.js', '卡片拖拽接入显式状态机并记录非法转移',
      (s2) => /DRAG_FLOW/.test(s2) && /function createDragFlow/.test(s2)
        && /flow\.dispatch\('start'\)/.test(s2)],
    ['ipc/seven-zip.js', '7z 解压在运行路径接入 archive-extract 状态机',
      (s2) => /withFlow\('archive-extract'/.test(s2) && /flow\.dispatch\('verify'\)/.test(s2)],
    ['ipc/dir-acl-links.js', '目录搬家在运行路径接入 dir-move 状态机',
      (s2) => /withFlow\('dir-move'/.test(s2) && /flow\.dispatch\('complete'\)/.test(s2)],
    ['ipc/dir-acl-links-helpers.js', 'R452 搬家后清理消失文件遗留空目录使用递归删除',
      (s2) => /function cleanGoneDir/.test(s2) && /recursive:\s*true,\s*force:\s*true/.test(s2)],
    ['ipc/fs-ops.js', 'R442 fs-ops 拆分出的加密/分片/垃圾/查重子模块已接线',
      (s2) => /require\('\.\/fs-ops-crypt'\)/.test(s2) && /require\('\.\/fs-ops-split'\)/.test(s2)
        && /require\('\.\/fs-ops-junk'\)/.test(s2) && /require\('\.\/fs-ops-dedupe'\)/.test(s2)
        && /require\('\.\.\/lib\/zip-entry-names'\)/.test(s2)],
    ['ipc/media-ffmpeg.js', 'R441 media-ffmpeg 拆分出的编码工具与录制子模块已接线',
      (s2) => /require\('\.\/media-encode-tools'\)/.test(s2) && /require\('\.\/media-rec'\)/.test(s2)],
    ['ipc/media-rec.js', '媒体录制与 GIF 子模块随包携带',
      (s2) => /registerRec/.test(s2) && s2.length > 1000],
  ],
  /* v0.14.9：事务 blocked 回滚持久化与互斥恢复、任务中心 finish 不丢末笔进度、
   * ZIP worker 超时回滚与启动失败回退、实测行高虚拟滚动、工具卡焦点环、TS 迁移产物。 */
  '0.14.9': [
    ['lib/fs-tx.js', '事务 blocked 项纳入未解决回滚并支持恢复归位',
      (s2) => /r\.state === 'blocked'/.test(s2) && /function classifyBlocked/.test(s2)
        && /r\.state === 'committed' \|\| r\.state === 'blocked'/.test(s2)],
    ['ipc/fs-tx-rename.js', '事务执行与恢复互斥锁及部分恢复日志重写',
      (s2) => /function withTxLock/.test(s2) && /withTxLock\(journalPath/.test(s2)
        && /journal\.write\(remaining\)/.test(s2)],
    ['lib/task-center.js', '进度合并器正常完成 flush 后封存与终态记录有界',
      (s2) => /function finish\(id\)/.test(s2) && /seal\(id, false\)/.test(s2) && /function pruneRecords/.test(s2)],
    ['main.js', '主进程正常完成走 progressCoalescer.finish',
      (s2) => /progressCoalescer\.finish\(ev\.task\.id\)/.test(s2)],
    ['lib/zip-large.js', 'ZIP worker 解压超时后按快照差集回滚且不碰原文件',
      (s2) => /function cleanupNewEntries/.test(s2) && /cleanupNewEntries\(fsp, nodePath, outDir, before\)/.test(s2)
        && /runZipWorker/.test(s2)],
    ['lib/zip-worker-run.js', 'ZIP worker 超时等待 terminate 完成且入口失败可回退',
      (s2) => /function isWorkerStartupFailure/.test(s2) && /void worker\.terminate\(\)|worker\.terminate\(\)/.test(s2)
        && /\.then\(done, done\)/.test(s2)],
    ['lib/hash-file.js', '文件哈希 worker 入口加载失败回退主线程',
      (s2) => /function isWorkerStartupFailure/.test(s2) && /WORKER_UNAVAILABLE/.test(s2)],
    ['lib/ui-table.js', '长表格虚拟滚动按实测行高计算',
      (s2) => /VIRTUAL_MIN = 300/.test(s2) && /vt-spacer/.test(s2) && /function measureRow/.test(s2)
        && /function computeWindow/.test(s2)],
    ['css/app.css', '工具卡焦点环挂在 :has(.tc-open:focus-visible)',
      (s2) => /\.tool-card:has\(\.tc-open:focus-visible\)/.test(s2)],
    ['lib/state-machine.js', 'TS 编译的纯状态机模块随包携带',
      (s2) => /function createStateMachine/.test(s2) && /ILLEGAL_TRANSITION/.test(s2)],
  ],

  /* v0.14.8：R341 主窗即时显示与首屏关键样式、首屏后懒加载、英文词典分片、
   * preload 精简、长表格虚拟滚动与屏幕外卡片跳过布局绘制。 */
  '0.14.8': [
    ['main/window-shell.js', 'R341 主窗即时显示与 dom-ready 打点',
      (s2) => /show:\s*immediateShow/.test(s2) && /shouldShowImmediately/.test(s2)
        && /bootMark\('dom-ready'\)/.test(s2)],
    ['index.bundled.html', 'R341 启动壳关键样式内联且拖放/拖拽脚本移出首屏',
      (s2) => /id="boot-critical"/.test(s2) && !s2.includes('<script src="js/drop-open.js">')
        && !s2.includes('<script src="js/card-drag.js">') && !s2.includes('<script src="js/input-hub.js">')],
    ['dist-renderer/core.min.js', 'R341 英文词典不再打进首屏核心包',
      (s2) => s2.length > 0 && !s2.includes('HeHe Toolbox')],
    ['dist-renderer/i18n-en.js', 'R341 英文词典分片随包携带',
      (s2) => s2.includes('HeHe Toolbox') && /I18N_DICT/.test(s2)],
    ['preload.bundle.js', 'R341 preload 精简后仍保留桥接与 resolvePageRule',
      (s2) => s2.length > 0 && Buffer.byteLength(s2) <= 24 * 1024
        && s2.includes('contextBridge') && /resolvePageRule/.test(s2)],
    ['lib/ui-table.js', 'R341 >300 行长表格虚拟滚动',
      (s2) => /VIRTUAL_MIN = 300/.test(s2) && /vt-spacer/.test(s2) && /renderVirtual/.test(s2)],
    ['css/app.css', 'R341 卡片 content-visibility 与虚拟占位行样式',
      (s2) => /content-visibility:\s*auto/.test(s2) && /\.vt-spacer/.test(s2)],
    ['js/app-extras.js', 'R341 首帧后懒加载接线与语言分片等待',
      (s2) => /createPostBoot/.test(s2) && /ensureLangReady/.test(s2) && /whenLazy/.test(s2)],
  ],

  /* v0.14.7：启动错峰与轻量基准；首屏核心包瘦身并按需加载；工具页按下预热与空闲预取补足；
   * 长表格 60 行分批渲染。 */
  '0.14.7': [
    ['main/lifecycle.js', 'R340 托盘/热键与周期任务延后首帧后，支持 HEHE_BENCH 自动退出',
      (s2) => /createTray\(\); applyHotkey\(storeGet\('settings\.hotkey', 'Alt\+Shift\+H'\)\); \}, 300\);/.test(s2)
        && /armStartupSchedules\(\); \} catch/.test(s2) && /600\);/.test(s2)
        && /process\.env\.HEHE_BENCH/.test(s2)],
    ['main/window-shell.js', 'R340 基准模式关闭后台节流',
      (s2) => /HEHE_SMOKE \|\| process\.env\.HEHE_BENCH/.test(s2)],
    ['index.html', 'R340 首屏不再同步加载 presets/exif/settings-spec',
      (s2) => !s2.includes('<script src="lib/presets.js">')
        && !s2.includes('<script src="lib/exif.js">')
        && !s2.includes('<script src="lib/settings-spec.js">')],
    ['js/tool-loader.js', 'R340 按需加载依赖覆盖 presets/exif/fail-text/ocr-guard',
      (s2) => /'js\/tools\/media\/video-press\.js': \['lib\/presets\.js'\]/.test(s2)
        && /'lib\/exif\.js', 'lib\/fail-text\.js'/.test(s2)
        && /'js\/tools\/media\/batch-ocr\.js': \['lib\/ocr-guard\.js'\]/.test(s2)],
    ['js/lazy-libs.js', 'R340 按下即预热与空闲预取补足（上限 6、轻量模式跳过）',
      (s2) => /addEventListener\('pointerdown', fire/.test(s2)
        && /MAX_IDLE_PREFETCH = 6/.test(s2) && /'liteMode'\) === true/.test(s2)],
    ['lib/ui-table.js', 'R340 长表格 60 行首帧渲染、其余逐帧补齐',
      (s2) => /TABLE_CHUNK/.test(s2) && /requestAnimationFrame/.test(s2)],
  ],

  /* v0.14.6：批量重命名接入事务日志与崩溃恢复；隐藏窗口冒烟改用 MessageChannel；
   * 工具卡透明铺满按钮消除嵌套交互；灰标签对比度与像素基线日期固定。 */
  '0.14.6': [
    ['main/ipc-register.js', 'R339 事务重命名 IPC 已注册',
      (s2) => /require\('\.\.\/ipc\/fs-tx-rename'\)\.register/.test(s2)],
    ['ipc/fs-tx-rename.js', 'R339 事务通道处理计划执行与崩溃自动恢复',
      (s2) => /normalizePlan/.test(s2) && /createJournal/.test(s2) && /raw === null|raw == null/.test(s2)],
    ['js/tools/file-tools.js', 'R339 批量重命名/改后缀走事务通道且恢复走日志',
      (s2) => /FS\.TX_RENAME, plan\.map\(/.test(s2) && /FS\.TX_RENAME, null/.test(s2)
        && /page\.isConnected === false\) return;/.test(s2)],
    ['js/app.js', 'R339 工具卡透明铺满按钮承担打开动作',
      (s2) => /class: 'tc-open'/.test(s2) && /stopPropagation\(\); openTool\(t\.id\)/.test(s2)],
    ['lib/smoke-test.js', 'R339 隐藏窗口冒烟用 MessageChannel 让出宏任务',
      (s2) => /new MessageChannel\(\)/.test(s2)],
    ['css/app.css', 'R339 工具卡透明按钮与灰标签对比度规则',
      (s2) => /\.tool-card \.tc-open\s*\{/.test(s2) && /\.tag-gray \{[^}]*var\(--text-2\)/.test(s2)],
  ],

  /* v0.14.5：主窗启动/重载期间也等页面就绪再发事件；托盘工具项判断 false；
   * 托盘 OCR 失败路径删除临时图。 */
  '0.14.5': [
    ['main/window-shell.js', 'R327 主窗启动/重载期间也要等页面就绪',
      (s2) => /let mainPageReady = false;/.test(s2) && /WindowShow\.waitForPageReady\(w/.test(s2)
        && /hadWin \? win : null/.test(s2) && /did-start-loading/.test(s2)],
    ['lib/window-show.js', 'R327 waitForPageReady 覆盖 did-finish-load/closed/超时',
      (s2) => /function waitForPageReady\(win, isReady/.test(s2)
        && /did-finish-load', onLoaded/.test(s2) && /onClosed/.test(s2)],
    ['lib/tray-menu-items.js', 'R327 托盘工具等待 false，OCR 失败删除临时图',
      (s2) => /if \(ok !== false\) open\(\)/.test(s2) && /sent = true/.test(s2)
        && /if \(file && !sent\)/.test(s2)],
  ],

  /* v0.14.4：主窗重建/托盘事件等待加载、贴图窗句柄固定与幂等清理、OCR 临时图统一消费回收、
   * 激活标签不重绘、进度条 NaN/复位、空文件分片进度与 RENAME 解析路径一致。 */
  '0.14.4': [
    ['main/window-shell.js', 'R326 主窗 closed 取消任务固定 webContents id，重建时等待 did-finish-load',
      (s2) => /const ownerId = self\.webContents\.id;/.test(s2) && /cancelOwnedBy\(ownerId\)/.test(s2)
        && /webContents\.once\('did-finish-load', \(\) => finish\(true\)\)/.test(s2)],
    ['ipc/window-manager.js', 'R326 贴图窗口 id 创建时固定且失败/关闭共用幂等清理',
      (s2) => /const pinId = bw\.id;/.test(s2) && /function cleanupPin\(\)/.test(s2)
        && /bw\.on\('closed', cleanupPin\)/.test(s2)],
    ['js/tools/media/screenshot-ocr.js', 'R326 OCR 待处理截图统一消费回收且支持保活页连续截图',
      (s2) => /OcrGuard\.createPending/.test(s2) && /__heheOcrConsume/.test(s2)
        && /pendingOcr\.drop\(true\)/.test(s2)],
    ['lib/ocr-guard.js', 'R326 OCR 待处理临时图控制器含归属 token 与可取消定时器',
      (s2) => /function createPending\(d\)/.test(s2) && /__ocrPendingOwner/.test(s2)
        && /clearTimeout\(it\.t\)/.test(s2)],
    ['js/app.js', 'R326 点击已激活标签不重绘且保活 OCR 页可立即消费新截图',
      (s2) => /state\.view\.type === 'tool' && state\.view\.toolId === id\) return;/.test(s2)
        && /__heheOcrConsume\(\)/.test(s2)],
    ['js/ui.js', 'R326 进度条非有限值与重启复位',
      (s2) => /Number\.isFinite\(n\)/.test(s2) && /p\.firstChild\.style\.width = '0%'[\s\S]{0,140}?lastPct = -1;/.test(s2)],
    ['ipc/fs-ops.js', 'R326 空文件分片收尾进度不发 0/0 且 RENAME 使用解析路径',
      (s2) => /Math\.max\(1, st\.size\)/.test(s2) && /await fsp\.rename\(rf, rt\)/.test(s2)],
    ['lib/tray-menu.js', 'R326 托盘错误提示等待主窗加载完成后再通知',
      (s2) => /r && typeof r\.then === 'function'[\s\S]{0,140}?ok !== false/.test(s2)],
  ],

  '0.8.3': [
    ['lib/power-gate.js', '横杠写法（shutdown -a / -s 对称）',
      (s) => /const SAFE_ARGS_RE = \/\\s\[\/-\]\(a\|\\\?\)/.test(s)
        && /UNSAFE_SWITCH_RE = \/\(\^\|\\s\)\[\/\|\-\]/.test(s)],
    ['js/drop-open.js', 'bind 幂等标记',
      (s) => /__dropOpenBound/.test(s)],
    ['css/app.css', '拖拽遮罩用 --card-bg（无 --bg-1 引用）',
      (s) => {
        /* 剥注释再判：修复说明里会写「没有 --bg-1 这个变量」，直接搜会假阳性 */
        const decl = s.replace(/\/\*[\s\S]*?\*\//g, '');
        return !/var\(--bg-1\)/.test(decl)
          && /\.drop-overlay-inner\s*\{[^}]*background:\s*var\(--card-bg\)/.test(decl);
      }],
    ['js/tools/pdf-plus.js', '页码扣除跳过页',
      (s) => /const n = i \+ 1 - skip;/.test(s)],
    ['js/app.js', 'consumePendingClip 具名函数',
      (s) => /function consumePendingClip\(page, toolId\)/.test(s)],
    ['js/app.js', '保活分支调用 consumePendingClip',
      (s) => /consumePendingClip\(rec\.el/.test(s)],
  ],
  '0.8.4': [
    ['lib/power-gate.js', 'F1 if 条件剥离（stripIfCondition）',
      (s) => /function stripIfCondition/.test(s)],
    ['lib/power-gate.js', 'F1 PS 花括号块（extractBraces）',
      (s) => /function extractBraces/.test(s)],
    ['lib/power-gate.js', 'F1 iex / Invoke-Expression fail-closed',
      (s) => /invoke-expression/.test(s) && /iex/.test(s)],
    ['lib/path-guard.js', 'F2 深层保护不再受 recursive 限定',
      (s) => {
        /* 剥注释后不应再有 `recursive && isCriticalDeep` 这种限定 */
        const decl = s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        return !/recursive\s*&&\s*isCriticalDeep/.test(decl)
          && /if \(isCriticalDeep\(abs\)\)/.test(decl);
      }],
    ['lib/path-guard.js', 'F5 共用 stringPathOrError 助手',
      (s) => /function stringPathOrError/.test(s)],
    ['js/ui-files.js', 'F4 expandNotice 缺省自取上限',
      (s) => /maxFiles\s*>\s*0\s*\)\s*\?\s*maxFiles\s*:\s*expandMaxFiles\(\)/.test(s)],
    ['js/tools/mojibake-fix.js', 'F3 不再引用 --fill-1',
      (s) => !/var\(--fill-1\)/.test(s.replace(/\/\*[\s\S]*?\*\//g, ''))],
    ['js/tools/disk-health.js', 'F3 不再引用 --fill-1',
      (s) => !/var\(--fill-1\)/.test(s.replace(/\/\*[\s\S]*?\*\//g, ''))],
    ['js/drop-open.js', 'F6 takePending 按 toolId 过滤',
      (s) => /p\.toolId\s*&&\s*toolId\s*&&\s*p\.toolId\s*!==\s*toolId/.test(s)],
    ['js/clip-actions.js', 'F6 takePendingClip 按 toolId 过滤',
      (s) => /p\.toolId\s*&&\s*toolId\s*&&\s*p\.toolId\s*!==\s*toolId/.test(s)],
  ],
  '0.8.5': [
    ['lib/power-gate.js', 'R1 递归可执行位判定（textHasDanger）',
      (s) => /function textHasDanger/.test(s) && /textHasDanger\(/.test(s)],
    ['lib/power-gate.js', 'R1 iex 出现即拦',
      (s) => /invoke-expression/.test(s) && /iex/.test(s)],
    ['lib/power-gate.js', 'R1 引号感知的条件剥离',
      (s) => /function stripIfCondition/.test(s)],
    ['lib/fs-ops.js', 'R2 单引号路径转义（concatFileLine）',
      (s) => {
        if (!/function concatFileLine/.test(s)) return false;
        /* 判据：函数体里必须有 `'\\''` 这段转义序列。
         * 【不用正则写这个判据】转义在正则字面量里要套四层反斜杠，
         * 写错一次就会变成永远匹配不上（假红）或永远匹配（假绿）。
         * 直接数源码里的字符码：两个反斜杠 + 两个单引号。 */
        const fn = s.slice(s.indexOf('function concatFileLine'), s.indexOf('module.exports'));
        const need = '\\'.repeat(2) + "''";
        return fn.indexOf(need) !== -1;
      }],
    ['ipc/media-ffmpeg.js', 'R2 concat 清单改用 concatFileLine',
      (s) => /concatFileLine/.test(s)],
    ['lib/sensitive.js', 'R3 GitHub fine-grained token 判据',
      (s) => /github_pat_/.test(s)],
    ['css/app.css', 'R4 首页分类网格响应式断点',
      (s) => /@media\s*\(max-width:\s*1023px\)[\s\S]{0,120}\.home-cats/.test(s)],
    ['css/app.css', 'R6 拖拽区 busy 状态样式',
      (s) => /\.dropzone\.busy/.test(s)],
    ['main.js', 'R5 preview-tmp 清扫',
      (s) => /function sweepPreviewTmp/.test(s) && /sweepPreviewTmp\(\)/.test(s)],
    ['js/auxwin/snip-2.js', '死代码 W/H 已清理',
      (s) => !/const W = \+params\.get/.test(s)],
    ['js/channels.js', '陈旧迁移注释已修正',
      (s) => !/只迁移了两个域/.test(s)],
  ],
  '0.8.6': [
    ['js/cmdk.js', 'N1 命令面板存在且接了五个动作',
      (s2) => /@home/.test(s2) && /@settings/.test(s2) && /@theme/.test(s2) && /@lang/.test(s2)],
    ['js/cmdk.js', 'N1 复用 Registry.search（排序只有一份）',
      (s2) => /window\.Registry\.search\(/.test(s2)],
    ['js/tools/chain.js', 'N2 工具链：六个操作都在',
      (s2) => /compress-image/.test(s2) && /rename-seq/.test(s2) && /to-pdf/.test(s2)],
    ['js/tools/chain.js', 'N2 图片转 PDF 用 pdf-lib 本地（不依赖 Office）',
      /* 【必须剥掉注释再判】源码里有一大段解释「为什么不能走
       * OFFICE.CONVERT」，不剥注释的话那段解释会被当成"还在用它"，
       * 检查永远红、而且红的原因看起来像没修好。 */
      (s2) => {
        const code = s2.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        return /embedJpg|embedPng/.test(code) && !/OFFICE\.CONVERT/.test(code);
      }],
    ['js/tools/chain.js', 'N2 哈希取 r.hex.sha256',
      (s2) => /r\.hex\.sha256/.test(s2)],
    ['js/tools/pdf-pages.js', 'N3 PDF 页面管理存在',
      (s2) => /function parseRange/.test(s2) && /removePage|copyPages/.test(s2)],
    ['js/tools/win-layout.js', 'N4 窗口布局：六种布局 + 示意图',
      (s2) => /v-split/.test(s2) && /grid-4/.test(s2) && /function layoutPreviewSvg/.test(s2)],
    ['js/tools/win-layout.js', 'N4 Place 用 SW_RESTORE + NOACTIVATE',
      (s2) => /ShowWindow\(p,\s*9\)/.test(s2) && /0x4\s*\|\s*0x10/.test(s2)],
    ['js/registry.js', 'N5 三个新工具都登记进 ORDER',
      (s2) => /'tool-chain'/.test(s2) && /'pdf-pages'/.test(s2) && /'win-layout'/.test(s2)],
    ['lib/channels.js', 'N4 winmgr:place 通道存在',
      (s2) => /WINMGR\.PLACE|winmgr:place/.test(s2)],
    ['main.js', 'N4 Handlers 已注册 place + workArea',
      (s2) => /WINMGR\.PLACE/.test(s2) && /workArea:/.test(s2)],
    ['js/tools/dev.js', 'N6 取色器：历史色板 + 多格式',
      (s2) => /color-history/.test(s2) && /colorRefOf/.test(s2) && /paintFormats/.test(s2)],
    ['js/registry.js', 'N7 分类有 intro/introEn',
      (s2) => /introEn:/.test(s2)],
    ['css/app.css', 'N7 卡片等高等宽',
      (s2) => /grid-auto-rows:\s*1fr/.test(s2) && /hc-intro/.test(s2)],
    ['js/icons.js', 'N8 refresh 图标已修（弧与箭头同源）',
      (s2) => /M21 12a9 9 0 1 1-2\.64-6\.36/.test(s2)],
  ],
  '0.8.7': [
    ['lib/power-gate.js', 'S1 wmic 词根已加',
      (s2) => /'wmic'/.test(s2)],
    ['lib/power-gate.js', 'S1 POWER_CMD_RE 覆盖 wmic 形态',
      (s2) => /wmic\\b/.test(s2)],
    ['js/tools/office.js', 'S2 office 无 sanitizer 退化为纯文本',
      (s2) => /box\.textContent = r\.content/.test(s2)],
    ['js/tools/dev.js', 'S2 dev 无 sanitizer 退化为纯文本',
      (s2) => /view\.textContent = ta\.value/.test(s2)],
    ['js/tools/qr.js', 'S3 错误消息已转义',
      (s2) => /escapeHtml\(e && e\.message/.test(s2)],
    ['js/tools/sys-tools.js', 'S3 sys 错误消息已转义 x2',
      (s2) => (s2.match(/escapeHtml\(e\.message\)/g) || []).length >= 2],
    ['js/tools/media/shared.js', 'S4 loadImg revoke objectURL',
      (s2) => /URL\.revokeObjectURL\(url\)/.test(s2)],
    ['js/tools/qr.js', 'S4 qr revoke objectURL',
      (s2) => /dropLastUrl/.test(s2) && /lastObjUrl = URL\.createObjectURL/.test(s2)],
    ['js/tools/media/screenshot-ocr.js', 'S4 ocr revoke objectURL',
      (s2) => /dropLastUrl/.test(s2)],
    ['js/tools/media/img-compress.js', 'S6 批量停止：cancelFlag + break',
      (s2) => /let cancelFlag/.test(s2) && /if \(cancelFlag\) break/.test(s2)],
    ['js/tools/media/img-watermark.js', 'S6 批量停止：cancelFlag + break',
      (s2) => /let cancelFlag/.test(s2) && /if \(cancelFlag\) break/.test(s2)],
    ['js/tools/media/batch-ocr.js', 'S6 批量停止：cancelFlag + break',
      (s2) => /let cancelFlag/.test(s2) && /if \(cancelFlag\) break/.test(s2)],
    ['js/tools/text-codec.js', 'S7 URL 解码错误提示',
      (s2) => /decodeErrHint\(String\(\(e && e\.message\)/.test(s2)],
    ['js/icons.js', 'S8 palette/line 图标已补',
      (s2) => /palette:/.test(s2) && /line:/.test(s2)],
    ['js/icons.js', 'S8 refresh 图标已修',
      (s2) => /M21 12a9 9 0 1 1-2\.64-6\.36/.test(s2)],
  ],
  /* v0.8.8：第四轮审查 18 处修复 + 四项新功能。
   * 每组都挑「产物里能读到、且改回去就会重现 bug」的那一行 —— 不锁文案。 */
  '0.8.8': [
    ['lib/ps-script.js', 'P1 更新脚本 BOM 约定（独立模块）',
      (s2) => /withBom/.test(s2) && /\\uFEFF/.test(s2)],
    ['main.js', 'P1 两处脚本写盘都走 withBom',
      (s2) => /psScript\.withBom\(ps\)/.test(s2) && /psScript\.withBom\(rb\)/.test(s2)],
    ['main.js', 'P1 更新脚本起不来不再假装升级（psStarted）',
      (s2) => /if \(!psStarted\)/.test(s2) && /WindowsPowerShell/.test(s2)],
    ['lib/power-gate.js', 'P2 电源门禁：caret 转义 + 变量首词',
      (s2) => /function isVariableHead/.test(s2) && /\\\^\(\[\\s\\S\]\)/.test(s2.replace(/\\\\/g, '\\'))],
    ['lib/power-gate.js', 'P2 延迟展开只在 /v:on 下 fail-closed',
      (s2) => /\\\/v:on/.test(s2) && /!\[\^!\\s\]\+!/.test(s2)],
    ['js/ui-files.js', 'P3 消费拖拽支持显式 toolId',
      (s2) => /function consumePendingDrop\(explicitToolId\)/.test(s2)],
    ['js/app.js', 'P3 保活复用传 v.toolId',
      (s2) => /consumePendingDrop\(v\.toolId\)/.test(s2)],
    ['js/tools/pdf-plus.js', 'P4 字体无条件 embed（只加页码不崩）',
      (s2) => /const font = await doc\.embedFont/.test(s2) && !/if \(wantWm\) font =/.test(s2)],
    /* 【P5（工具链哈希结果进报告）不在 0.8.8 的产物里】
   * 这是本版的已知偏差：代码修复在 v0.8.8 发布之后才真正落地（原先只有
   * 方案没有实现），因此对 0.8.8 的产物校验不能把它列为必过项；
   * 等下一版构建后再把这条加进对应的版本块。 */
    ['js/tools/win-layout.js', 'P6 首屏枚举并裁剪失效选择',
      (s2) => /chosen = chosen\.filter/.test(s2)],
    ['ipc/media-ffmpeg.js', 'P7 录制中途死亡记 recDeath',
      (s2) => /recDeath/.test(s2) && /recExpectedStop/.test(s2)],
    ['main.js', 'P8 更新包死锁：认领自己的旧包',
      (s2) => /isOwnUpdateArtifact/.test(s2)],
    ['js/cmdk.js', 'P9 键盘监听挂 document 并可摘除',
      (s2) => /document\.addEventListener\('keydown', onKey\)/.test(s2)
        && /document\.removeEventListener\('keydown', onKey\)/.test(s2)],
    ['js/tools/dev.js', 'P10 取色器不再累积 onCleanup 闭包',
      (s2) => {
        /* 剥注释再判：说明文字里会引用旧写法 App.onCleanup(cleanup)，
         * 直接搜全文会假阳性（同 0.8.3/0.8.4 那几条的处理）。 */
        const code = s2.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        return /pickCleanup/.test(code) && !/App\.onCleanup\(cleanup\)/.test(code);
      }],
    ['js/tools/pdf-pages.js', 'P11 读取失败清空四个状态',
      (s2) => /doc = null; srcB64 = null; pageOrder = \[\]; rotations/.test(s2)],
    ['js/ui-files.js', 'P12 dropzone 点击防重入',
      (s2) => /if \(picking\) return/.test(s2) && /finally \{ picking = false; \}/.test(s2)],
    ['main.js', 'P13 update:apply 目标不再由渲染层指定',
      (s2) => {
        /* 剥注释：注释里保留了「原来的写法是 opts.target」这段历史，
         * 直接否定会被自己的说明文字误判成失败。 */
        const code = s2.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        return /PORTABLE_EXECUTABLE_FILE \|\| app\.getPath\('exe'\)/.test(code) && !/opts\.target/.test(code);
      }],
    ['lib/fs-ops.js', 'P15 排他占位改名（placeUnique）',
      (s2) => /async function placeUnique/.test(s2) && /open\(cand, 'wx'\)/.test(s2)],
    /* 【位置跟着实现走】原子写在 0.12.2 从 ipc/fs-ops.js 抽到 lib/atomic-write.js
     * （fs-ops 顶到巨型文件棘轮 + 抽出去能单测回滚分支）。查旧位置会永久假红。 */
    ['lib/atomic-write.js', 'P16 原子写拒绝目录目标',
      (s2) => /DEST_IS_DIR/.test(s2)],
    ['lib/path-guard.js', 'P17/P18 盘符相对 + \\\\?\\ 前缀',
      (s2) => /DRIVE_RELATIVE/.test(s2) && s2.indexOf('{2}[?.]') >= 0],
    ['lib/restore-point.js', 'N4 还原点解析独立模块',
      (s2) => /parseVssStorage/.test(s2) && /parseDmtfTime/.test(s2)],
    ['lib/startup-inventory.js', 'N3 启动项归一化独立模块',
      (s2) => /normalizeTasks/.test(s2) && /normalizeStartupFolder/.test(s2)],
    ['main.js', 'N3/N4 新通道与高危能力接线',
      (s2) => /CH\.AUTOSTART\.INVENTORY/.test(s2) && /'restore-point-delete'/.test(s2)
        && /'sys:restore-delete': 'restore-point-delete'/.test(s2)],
    ['js/tools/sys-tools.js', 'N1 空间分析器下钻（面包屑）',
      (s2) => /function breadcrumb/.test(s2) && /DIR_CHILDREN/.test(s2)],
    ['js/tools/sys-tools.js', 'N2 清理类别带 defaultOff / needsAdmin',
      (s2) => /checked: !it\.defaultOff/.test(s2) && /it\.needsAdmin/.test(s2)],
    ['lib/channels.js', 'N4 通道常量全量迁移 188/188',
      (s2) => /TOTAL: 188/.test(s2) && /MIGRATED: 188/.test(s2)],
  ],
  /* v0.8.9：新增「开发环境」（便携运行时 + 用户环境管理）。 */
  '0.8.9': [
    ['js/tools/env-manager.js', 'E1 工具页进了包，且默认加入用户环境',
      (s2) => /安装后加入当前用户环境（推荐）/.test(s2) && /ENV\.INSTALL/.test(s2)],
    ['js/tools/env-manager.js', 'E2 保留仅本工具与官方安装器入口',
      (s2) => /仅本工具箱使用/.test(s2) && /官方安装器/.test(s2)],
    ['ipc/env-manager.js', 'E3 IPC 域在包里，七个通道齐全',
      (s2) => ['APPLY', 'CATALOG', 'DETECT', 'INSTALL', 'REMOVE', 'UNAPPLY', 'OPEN_TERMINAL']
        .every((k) => s2.indexOf('CH.ENV.' + k) !== -1)],
    ['ipc/env-manager.js', 'E4 只写 User 作用域且不碰系统 PATH',
      (s2) => {
        /* 剥注释再判：说明文字里写了「不用 setx」「不碰系统 PATH」，
         * 直接对全文搜会被自己的注释误伤。 */
        const code = s2.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
        return /['"]User['"]/.test(code) && !/\bsetx\b/i.test(code) && !/HKLM|HKEY_LOCAL_MACHINE/i.test(code);
      }],
    ['ipc/env-manager.js', 'E5 先校验 SHA-256 再解压',
      (s2) => s2.indexOf('sha256File(archive)') !== -1
        && s2.indexOf('sha256File(archive)') < s2.indexOf('await extractArchive(archive, staging, rt)')],
    ['lib/env-catalog.js', 'E6 四个运行时与固定 SHA 都在包里',
      (s2) => /22\.23\.5/.test(s2) && /21\.0\.13/.test(s2) && /3\.12\.16/.test(s2) && /16\.2\.0/.test(s2)
        && (s2.match(/[a-f0-9]{64}/g) || []).length >= 4],
    ['lib/env-path.js', 'E7 不重排用户 PATH、保留尾分号',
      (s2) => /prependEntries/.test(s2) && /trailing \? ';' : ''/.test(s2)],
    ['lib/env-detect.js', 'E8 检测解析在包里',
      (s2) => /parsePyLauncher/.test(s2) && /parseJavaVersion/.test(s2)],
    ['lib/channels.js', 'E9 通道常量 195',
      (s2) => /TOTAL: 195/.test(s2) && /MIGRATED: 195/.test(s2) && /APPLY: 'env:apply'/.test(s2)],
    ['index.html', 'E10 页面引入 env-manager.js',
      (s2) => /js\/tools\/env-manager\.js/.test(s2)],
  ],
  /* v0.9.0：第五轮审查后的开发环境修复与加固。 */
  '0.9.0': [
    ['ipc/env-manager.js', 'F1 读用户环境强制 UTF-8 + 未展开原值',
      (s2) => /\[Console\]::OutputEncoding=\[System\.Text\.Encoding\]::UTF8/.test(s2)
        && /DoNotExpandEnvironmentNames/.test(s2)],
    ['ipc/env-manager.js', 'F2 按注册表原类型写回（不再用 .NET API）',
      (s2) => /-Type ExpandString/.test(s2) && !/\[Environment\]::SetEnvironmentVariable\(/.test(s2)],
    ['ipc/env-manager.js', 'F3 串行锁 + 同运行时安装互斥',
      (s2) => /withEnvLock/.test(s2) && /installing\.has\(id\)/.test(s2)],
    ['ipc/env-manager.js', 'F4 缓存先校验 SHA，不符重下',
      (s2) => /useCache && \(await sha256File\(archive\)\) !== rt\.sha256/.test(s2)],
    ['ipc/env-manager.js', 'F5 残留清扫 + 安装包清理通道',
      (s2) => /sweepEnvRoot/.test(s2) && /CH\.ENV\.CLEAN/.test(s2)],
    ['ipc/env-manager.js', 'F6 探测并行 + 终端走临时 .cmd',
      (s2) => /Promise\.all\(\[detectPython\(\), detectNode\(\), detectJava\(\), detectGcc\(\)\]\)/.test(s2)
        && /\.term-/.test(s2)],
    ['lib/channels.js', 'F7 通道常量 196',
      (s2) => /TOTAL: 196/.test(s2) && /MIGRATED: 196/.test(s2) && /CLEAN: 'env:clean'/.test(s2)],
    ['js/tools/i18n.js', 'F8 开发环境正文已双语（env 域）',
      (s2) => /env: \{/.test(s2) && /安装后加入当前用户环境（推荐）/.test(s2)],
    ['js/tools/env-manager.js', 'F9 工具页标记 i18n 且走 T()',
      (s2) => /i18n: true/.test(s2) && /TT\('env', zh, vars\)/.test(s2)],
    ['main.js', 'F10 跨卷目录搬运走递归复制',
      (s2) => /st\.isDirectory\(\)/.test(s2) && /fsp\.cp\(src, dst, \{ recursive: true, force: true \}\)/.test(s2)],
  ],
  /* v0.9.1：第六～十一轮审查修复。 */
  '0.9.1': [
    ['lib/power-gate.js', 'G1 Get-Command 间接执行判据',
      (s2) => /get-command\|gcm/.test(s2) && s2.indexOf('[&.]') !== -1],
    ['main.js', 'G2 restore-delete 模式白名单（无 fail-open）',
      (s2) => /mode === 'all' \? '\/all' : null/.test(s2)
        && !/mode === 'oldest' \? '\/oldest' : '\/all'/.test(s2)],
    ['lib/temp-names.js', 'G3 重命名暂存名进白名单',
      (s2) => /RENAME_TMP/.test(s2) && /\\\.hehe-ren-\\d\{10,\}/.test(s2)],
    ['js/tools/file-tools.js', 'G4 崩溃恢复走事务日志 + 自动恢复',
      (s2) => /TX_RENAME, null/.test(s2) && /已恢复上次未完成的/.test(s2)],
    ['lib/path-guard.js', 'G5 新建目录记录（EEXIST 不算）',
      (s2) => /ensureDirectoryInsideTracked/.test(s2) && /freshlyMade/.test(s2)],
    ['ipc/fs-ops.js', 'G6 ZIP 回滚由深到浅 rmdir',
      (s2) => /createdDirs\.length - 1/.test(s2) && /rmdir\(createdDirs\[i\]\)/.test(s2)],
    ['css/app.css', 'G7 btn-danger hover 跟随主题',
      (s2) => /\.btn-danger:hover:not\(:disabled\) \{ background: var\(--danger-solid\);/.test(s2)],
    ['js/app.js', 'G8 设置页开发环境门禁说明',
      (s2) => /danger\.envNote/.test(s2)],
  ],
  /* v0.9.2 + v0.9.3：safe-name 抽离与第十二轮审查修复。 */
  '0.9.2': [
    ['lib/safe-name.js', 'H1 safe-name 纯函数模块存在',
      (s2) => /fromUrl/.test(s2) && /fromTitle/.test(s2)],
    ['js/tools/net-tools.js', 'H2 渲染层接 window.SafeName',
      (s2) => /SafeName && window\.SafeName\.fromUrl/.test(s2)],
    ['lib/safe-name.js', 'H3 隐藏文件名保留前导点（只剥纯点）',
      (s2) => /\^\\\.\+\$/.test(s2) && !/replace\(\^\\\.\+\(/.test(s2)],
  ],
  '0.9.3': [
    ['js/tools/dev.js', 'J1 http-client send 接 ui.guard',
      (s2) => /const send = window\.ui\.guard\(async/.test(s2)],
    ['js/tools/office.js', 'J2 七处长任务接防重入',
      (s2) => (s2.match(/guard\(async|window\.ui\.guard\(/g) || []).length >= 7],
    ['lib/hw-encode.js', 'J3 cqFor 回退对齐界面默认 crf23',
      (s2) => /CQ_FALLBACK_CRF = 23/.test(s2)],
    ['lib/lan-scan.js', 'J4 mergeDevices 始终列出本机',
      (s2) => /source: 'self'/.test(s2) && /isSelf: true/.test(s2)],
    ['js/tools/lan-scan.js', 'J5 渲染层「本机」标签',
      (s2) => /'self': '本机'/.test(s2)],
    ['js/tools/env-manager.js', 'J6 环境检测失败如实报错（不再伪装成没有已装环境）',
      (s2) => /检测本机环境失败/.test(s2)],
  ],
  /* v0.9.4：取消/生命周期收口 + 测试环境根治。 */
  '0.9.4': [
    /* ---- P0 两处「假成功」 ---- */
    ['main.js', 'K1 runCmd 按退出码判定（非零默认抛，防"有输出就算成功"）',
      (s2) => /if \(code !== 0 && !opts\.allowNonZero\)/.test(s2)
        && /allowNonZero/.test(s2)],
    ['js/tools/sys-tools.js', 'K2 定时关机检查退出码（非零不 arm）',
      (s2) => /code !== 0/.test(s2) && /退出码/.test(s2)],
    ['js/tools/sys-tools.js', 'K3 取消定时先收集真实结果，全成功才清状态',
      (s2) => /const failures = \[\]/.test(s2) && /failures\.length/.test(s2)
        && /可能仍在生效/.test(s2)],
    /* ---- P1 取消窗口 ---- */
    ['lib/run-token.js', 'K4 per-run token 判据模块存在',
      (s2) => /isCurrentRun/.test(s2) && /planStaleCleanup/.test(s2)],
    ['js/tools/net-tools.js', 'K5 下载页用 downloadRunSeq（不用布尔 pageDead）',
      (s2) => /downloadRunSeq/.test(s2) && !/pageDead = false/.test(s2)],
    ['js/tools/media/screen-rec.js', 'K6 录屏用 token 而非布尔 destroyed',
      (s2) => /recordingRunToken/.test(s2) && /previewGeneration/.test(s2)
        && !/destroyed = true/.test(s2)],
    /* ---- 媒体任务离开即停 ---- */
    ['js/tools/media/video-press.js', 'K7 压制页离开时 kill 任务',
      (s2) => /function pageCleanup\(/.test(s2) && /JOB\.KILL/.test(s2)],
    ['js/tools/media/video-trim.js', 'K8 裁剪页离开时 kill 任务',
      (s2) => /function pageCleanup\(/.test(s2) && /JOB\.KILL/.test(s2)],
    ['js/tools/media/av-convert.js', 'K9 转码页离开时 kill 任务',
      (s2) => /function pageCleanup\(/.test(s2) && /JOB\.KILL/.test(s2)],
    ['js/tools/media/img-compress.js', 'K10 图片压缩离开后不再写新文件',
      (s2) => /imgRunSeq/.test(s2) && /cancelFlag \|\| runToken !== imgRunSeq/.test(s2)],
    /* ---- 其它生命周期 ---- */
    ['js/tools/sys-tools.js', 'K11 系统定时 onEnter 过期分支清状态',
      (s2) => /已触发（已结束）/.test(s2)],
    ['js/tools/lan-scan.js', 'K12 局域网扫描离开后复位状态与按钮',
      (s2) => /scanRunSeq\+\+/.test(s2) && /作废/.test(s2)],
    /* ---- 测试环境根治（这一版的核心收益之一） ----
     * 【不放在这里】`scripts/` 不会打进产物（asar 里只有运行时文件），
     * 所以对 scripts/lib/electron-launch.js 做产物校验必然 SKIP。
     * 它的守卫由 test-source-assertions 与 test-round16-behavior 负责，
     * 不需要在「产物内容」这一层重复。 */
  ],
  /* v0.9.5：取消链路真正接通（EXEC.RUN 透传 allowNonZero）+ 批量任务生命周期 */
  '0.9.5': [
    ['main.js', 'L1 EXEC.RUN 透传 allowNonZero（数字退出码能回到渲染层）',
      (s2) => /const nn = !!allowNonZero/.test(s2)],
    ['main.js', 'L2 runCmd 非零默认 reject',
      (s2) => /if \(code !== 0 && !opts\.allowNonZero\)/.test(s2)],
    ['js/tools/sys-tools.js', 'L3 取消按 mode 分流（关机/睡眠/提醒）',
      (s2) => /isShutdownPlan/.test(s2) && /isOncePlan/.test(s2) && /onceId/.test(s2)],
    ['js/tools/sys-tools.js', 'L4 1116（本来就没有计划）算取消成功',
      (s2) => /code !== 0 && code !== 1116/.test(s2)],
    ['js/tools/sys-tools.js', 'L5 提醒取消零 IPC',
      (s2) => /已取消提醒/.test(s2)],
    ['ipc/env-manager.js', 'L6 解压/用户变量按 code 判成败',
      (s2) => (s2.match(/allowNonZero/g) || []).length >= 6],
    ['js/tools/text-tools.js', 'L7 TTS 停止用 per-run token',
      (s2) => /speakSeq/.test(s2)],
    ['js/tools/launch.js', 'L8 命令收藏有重入守卫',
      (s2) => /cmdRunSeq/.test(s2)],
    ['js/tools/target-size.js', 'L9 目标压缩离开即取消',
      (s2) => /targetRunSeq/.test(s2)],
    ['js/tools/media/img-batch.js', 'L10 批量图片有停止',
      (s2) => /cancelFlag/.test(s2)],
    ['js/tools/media/img-dedup.js', 'L11 相似图片缩略图网格',
      (s2) => /sim-grid/.test(s2)],
    ['js/tools/media/img-scramble.js', 'L12 混淆页有停止按钮',
      (s2) => /stopBtn/.test(s2) && /scrambleRunSeq/.test(s2)],
    ['js/tools/office.js', 'L13 PDF 转图片用 token',
      (s2) => /pdfImgRunSeq/.test(s2)],
    ['js/tools/pdf-plus.js', 'L14 PDF 水印/文字/瘦身用 token',
      (s2) => /wmRunSeq/.test(s2) && /txtRunSeq/.test(s2) && /slimRunSeq/.test(s2)],
    ['js/tools/media/screen-rec.js', 'L15 录屏开始防重入',
      (s2) => /starting/.test(s2)],
  ],
  /* v0.9.6：R18~R21 四轮审查修复 + MIT 开源。 */
  '0.9.6': [
    ['LICENSE', 'M1 MIT 许可随产物分发',
      (s2) => /MIT License/.test(s2) && /Permission is hereby granted/.test(s2)],
    ['lib/power-gate.js', 'M2 计划任务 / WMI 绕过已拦',
      (s2) => /SCHEDULER_HEADS/.test(s2) && /WMI_METHOD_HEADS/.test(s2)],
    ['lib/run-token.js', 'M3 顶层标识符改为模块专属（RunTokenApi）',
      (s2) => /RunTokenApi/.test(s2)],
    ['lib/img-pick.js', 'M4 同上（ImgPickApi）',
      (s2) => /ImgPickApi/.test(s2)],
    ['lib/path-text.js', 'M5 盘符根不退化',
      (s2) => /function dirname/.test(s2) && /function basename/.test(s2)],
    ['lib/path-guard.js', 'M6 别人 home 深处拒绝',
      (s2) => /inOtherUserHome/.test(s2) && /OTHER_HOME/.test(s2)],
    ['lib/once-schedule.js', 'M7 坏时间戳必须 drop',
      (s2) => /fireAtOf/.test(s2) && /decideOnce/.test(s2)],
  ],
  /* v0.9.7：R22/R23 —— 长路径前缀、归档预检 fail-closed、PATH 盘符语义、数据质量 */
  '0.9.7': [
    ['lib/path-text.js', 'M1 dirname/basename 认 \\\\?\\C: 长路径前缀',
      (s2) => /\\\\\?\\|DRIVE_ROOT/.test(s2) && /UNC_ROOT/.test(s2)],
    ['lib/env-path.js', 'M2 PATH 盘符根不剥成 C:（否则是"盘符当前目录"）',
      (s2) => /stripTrailingSep/.test(s2)],
    ['lib/env-path.js', 'M3 三写法归并（先 strip 再去重）',
      (s2) => /normalizeForCompare/.test(s2)],
    ['lib/archive-guard.js', 'M4 文件/目录同名冲突双向都拒',
      (s2) => /FILE_DIR_CONFLICT/.test(s2) && /dirLike\.has\(lower\)/.test(s2)],
    ['lib/archive-guard.js', 'M5 坏 size fail-closed（不再 Number()\|\|0）',
      (s2) => /BAD_SIZE/.test(s2) && /NEGATIVE_SIZE/.test(s2)],
    ['lib/disk-health.js', 'M6 空串/NaN 不当 0 读数',
      (s2) => /numOrNull/.test(s2)],
    ['js/tools/launch.js', 'M7 快捷启动坏 store 过滤 + 默认名推导',
      (s2) => /Array\.isArray/.test(s2) && /filter/.test(s2)],
    ['css/app.css', 'M8 长 URL 卡片断行（不顶出 160px 栅格）',
      (s2) => /overflow-wrap:\s*anywhere/.test(s2)],
  ],
  /* v0.9.8：R24~R29 —— 竞态收口、路径 / PATH 语义、归档预检 fail-closed */
  '0.9.8': [
    ['lib/path-guard.js', 'N1 盘符相对路径 C:foo 被拦（DRIVE_RELATIVE）',
      (s2) => /DRIVE_RELATIVE/.test(s2)],
    ['lib/archive-guard.js', 'N2 坏 size fail-closed（BAD_SIZE）',
      (s2) => /BAD_SIZE/.test(s2) && /NEGATIVE_SIZE/.test(s2)],
    ['lib/archive-guard.js', 'N3 文件/目录同名双向都拒',
      (s2) => /FILE_DIR_CONFLICT/.test(s2)],
    ['lib/path-text.js', 'N4 长路径前缀 \\\\?\\C: 与 UNC 共享根',
      (s2) => /DRIVE_ROOT/.test(s2) && /UNC_ROOT/.test(s2)],
    ['lib/env-path.js', 'N5 PATH 盘符根不剥成 C:',
      (s2) => /stripTrailingSep/.test(s2)],
    ['lib/disk-health.js', 'N6 空串 / NaN 不当 0 读数',
      (s2) => /numOrNull/.test(s2)],
    ['lib/sensitive.js', 'N7 纯小写长串不当密钥（避免误删 sha1）',
      (s2) => /looksLikeBase64Secret/.test(s2)],
    ['js/tools/net-tools.js', 'N8 网速页 per-run 序号 + onEnter 复位',
      (s2) => /speedRunSeq/.test(s2) && /disposed = false/.test(s2)],
    ['js/tools/chain.js', 'N9 链条在步骤边界可停',
      (s2) => /shouldStop/.test(s2) && /canceled: true/.test(s2)],
    ['ipc/fs-ops.js', 'N10 扫描返回绝对路径（相对根也能删）',
      (s2) => /walkDir\(scanRoot/.test(s2)],
    ['main.js', 'N11 TTS 长度上限 5000（IPC 层也拦）',
      (s2) => /5000/.test(s2)],
    ['lib/once-schedule.js', 'N12 坏 fireAt 不再启动即执行',
      (s2) => /fireAtOf|decideOnce/.test(s2)],
  ],
  /* v0.9.9：错误人话化 + 定时备份 + 任务队列 + 参数方案 + 快捷键 + 进程详情 */
  '0.9.9': [
    ['lib/err-human.js', 'P1 错误码翻译成人话（含建议）',
      (s2) => /humanize/.test(s2) && /SHUTDOWN_NO_PLAN/.test(s2)],
    ['lib/err-human.js', 'P2 认不出的错误保留原文、不编建议',
      (s2) => /matched/.test(s2) && /UNKNOWN/.test(s2)],
    ['lib/presets.js', 'P3 参数方案只保留已知字段',
      (s2) => /cleanValues/.test(s2) && /dropped/.test(s2)],
    ['lib/page-lifecycle.js', 'P4 页面生命周期统一判废与条件 finally',
      (s2) => /beginRun/.test(s2) && /stale\(\)/.test(s2)],
    ['lib/hotkey.js', 'P5 快捷键规范化与冲突校验',
      (s2) => /normalizeString/.test(s2) && /validate/.test(s2)],
    ['lib/net-parse.js', 'P6 netstat 解析（IPv6/UDP）',
      (s2) => /parseNetstat/.test(s2) && /connectionsOf/.test(s2)],
    ['lib/job-queue.js', 'P7 任务分级（离页是否继续）',
      (s2) => /tierOf/.test(s2) && /continuesOnLeave/.test(s2)],
    ['js/tools/scheduled-backup.js', 'P8 定时备份工具页',
      (s2) => /PTIMED|拷贝|备份/.test(s2) && /COPY_TREE/.test(s2)],
    ['ipc/fs-ops.js', 'P9 备份失败不留半套（临时目录回滚）',
      (s2) => /hehe-bak/.test(s2) && /rm\(tmpDir/.test(s2)],
  ],
  /* v0.10.0：页面生命周期迁移到 30 个页面 */
  '0.10.0': [
    ['js/page-lifecycle-boot.js', 'Q1 一行接入辅助（空壳回退仍执行清理）',
      (s2) => /registerPageLifecycle/.test(s2) && /bootstrapPageLifecycle/.test(s2)],
    ['lib/page-lifecycle.js', 'Q2 领号/判废/条件 finally',
      (s2) => /beginRun/.test(s2) && /stale\(\)/.test(s2)],
    ['js/tools/media/audio-cut.js', 'Q3 audio-cut 已接入',
      (s2) => /registerPageLifecycle/.test(s2)],
    ['js/tools/media/video-press.js', 'Q4 video-press 已接入',
      (s2) => /registerPageLifecycle/.test(s2)],
    ['js/tools/lan-scan.js', 'Q5 lan-scan 已接入',
      (s2) => /registerPageLifecycle/.test(s2)],
    ['js/tools/scheduled-backup.js', 'Q6 scheduled-backup 已接入',
      (s2) => /registerPageLifecycle/.test(s2)],
    ['js/tools/office.js', 'Q7 office 两处都已接入',
      (s2) => (s2.match(/registerPageLifecycle/g) || []).length >= 2],
  ],
  /* v0.10.1：页面生命周期迁移完成（35 个页面，覆盖 100%） */
  '0.10.1': [
    ['js/tools/file-tools.js', 'R1 file-tools 已接入（快扫 + 内容搜索）',
      (s2) => (s2.match(/registerPageLifecycle/g) || []).length >= 2],
    ['js/tools/pdf-plus.js', 'R2 pdf-plus 三处都已接入',
      (s2) => (s2.match(/registerPageLifecycle/g) || []).length >= 3],
    ['js/tools/dev.js', 'R3 dev 三处都已接入',
      (s2) => (s2.match(/registerPageLifecycle/g) || []).length >= 3],
    ['js/tools/net-tools.js', 'R4 net-tools 四处都已接入',
      (s2) => (s2.match(/registerPageLifecycle/g) || []).length >= 4],
    ['js/tools/sys-tools.js', 'R5 sys-tools 五处都已接入（含磁盘分析与定时任务）',
      (s2) => (s2.match(/registerPageLifecycle/g) || []).length >= 5],
  ],
  /* v0.10.2：五项待办（任务续跑 / 备份增量 / 页面快捷键 / i18n / CLI） */
  '0.10.2': [
    ['js/page-lifecycle-boot.js', 'S1 任务续跑判据 shouldKillJob',
      (s2) => /shouldKillJob/.test(s2) && /continuesOnLeave/.test(s2)],
    ['lib/page-lifecycle.js', 'S2 离页按分级处理任务',
      (s2) => /continuesOnLeave/.test(s2) && /liveJobs/.test(s2)],
    ['ipc/fs-ops.js', 'S3 备份增量（跳过未变文件）',
      (s2) => /incremental/.test(s2) && /skippedUnchanged/.test(s2)],
    ['js/page-hotkeys.js', 'S4 页面内快捷键',
      (s2) => /register/.test(s2) && /handleKey/.test(s2)],
    ['js/tools/i18n.js', 'S5 新增 5 个文案域',
      (s2) => /avinfo/.test(s2) && /audiocut/.test(s2) && /imgstitch/.test(s2)
        && /screenshotocr/.test(s2) && /ffmpegsetup/.test(s2)],
    ['cli/hehe-cli.js', 'S6 CLI 命令行入口',
      (s2) => /mojibake/.test(s2) && /expr/.test(s2) && /main/.test(s2)],
  ],

  /* v0.10.3：main.js 拆分（6 个域搬到 ipc/）+ 设置页规格抽出 + 卡片拖拽 */
  '0.10.3': [
    ['ipc/sys-info.js', 'A1 系统信息域已在包里',
      (s2) => /CH\.SYS\.DISK_HEALTH/.test(s2) && /CH\.HOSTS\.WRITE/.test(s2)],
    ['ipc/exec-process.js', 'A2 进程域已在包里',
      (s2) => /CH\.EXEC\.RUN/.test(s2) && /killProcessChecked/.test(s2)],
    ['ipc/file-search.js', 'A3 全局搜索域已在包里',
      (s2) => /CH\.SEARCH\.QUERY/.test(s2)],
    ['ipc/update.js', 'A4 更新域已在包里',
      (s2) => /CH\.UPDATE\.AUTO_STATE/.test(s2) && /shouldAutoUpdate/.test(s2)],
    ['ipc/scheduler.js', 'A5 调度域已在包里',
      (s2) => /CH\.SCHED\.LIST/.test(s2) && /armAllSchedules/.test(s2)],
    ['ipc/office-convert.js', 'A6 文档转换域已在包里',
      (s2) => /CH\.OFFICE\.CONVERT/.test(s2)],
    /* A7 是最容易被漏的一步：模块在包里、但 main.js 没 require 它 ——
     * 那些通道就永远不会注册，用户点按钮报 No handler registered。 */
    ['main.js', 'A7 main.js 仍注册这些域',
      (s2) => /require\('\.\/ipc\/sys-info'\)/.test(s2)
        && /require\('\.\/ipc\/exec-process'\)/.test(s2)
        && /require\('\.\/ipc\/file-search'\)/.test(s2)
        && /require\('\.\/ipc\/update'\)/.test(s2)
        && /require\('\.\/ipc\/scheduler'\)/.test(s2)
        && /require\('\.\/ipc\/office-convert'\)/.test(s2)
        && /require\('\.\/ipc\/seven-zip'\)/.test(s2)
        && /require\('\.\/ipc\/snip'\)/.test(s2)],
    ['ipc/snip.js', 'A12 截图域已在包里',
      (s2) => /CH\.SNIP\.START/.test(s2) && /dropSnipSrc/.test(s2)],
    ['lib/settings-spec.js', 'A8 设置页规格在包里',
      (s2) => /SettingsSpec/.test(s2) && /prefGroups/.test(s2)],
    ['lib/sort-tools.js', 'A9 卡片排序在包里',
      (s2) => /applyCustomOrder/.test(s2) && /sortDefault/.test(s2)],
    ['ipc/seven-zip.js', 'A11 7z 域已在包里',
      (s2) => /CH\.SEVEN\.COMPRESS/.test(s2) && /sevenPwdArg/.test(s2)],
    ['js/card-drag.js', 'A10 拖拽模块在包里',
      (s2) => /CardDrag/.test(s2) && /function flip/.test(s2)],
    ['lib/tab-order.js', 'A13 标签落点计算在包里',
      (s2) => /computeDropTarget/.test(s2) && /applyDrop/.test(s2)],
    ['lib/settings-panel.js', 'A15 设置页模块在包里',
      (s2) => /function renderSettings/.test(s2)],
    ['lib/settings-sections.js', 'A15b 设置页分区实现拆到 settings-sections.js 且在包里',
      (s2) => /function drawGeneral/.test(s2) && /function drawAppearance/.test(s2) && /function drawTray/.test(s2)],
    /* 【A16 为什么单独一条】settings-panel.js 在包里、但 index.html 漏了
     * <script> —— app.js 拿到空对象，设置页静默失效（点了没反应，不报错）。
     * "文件在包里"与"被页面引用"是两个独立的失败点。 */
    ['index.html', 'A16 index.html 引入了 settings-panel.js',
      (s2) => /<script src="lib\/settings-panel\.js">/.test(s2)],
    /* 【A14 为什么单独一条】index.html 里 if 漏了 tab-order.js 的 <script>，
     * app.js 就取不到 window.TabOrder，标签拖拽静默退回"永远放末尾"——
     * 界面不报错，只有真拖一次才发现。这个文件进了包不等于被引用。 */
    ['lib/regex-worker.js', 'A17 正则 Worker 在包里',
      (s2) => /DEFAULT_TIMEOUT_MS/.test(s2) && /worker_threads/.test(s2)],
    /* 【A18】模块在包里、但工具页没接线 —— 匹配仍走同步，ReDoS 仍会卡死界面。
     * 这条与 A17 分开，理由同 A14/A16：文件存在 ≠ 被使用。 */
    ['js/tools/json-regex.js', 'A18 正则工具页接了 RegexWorker',
      (s2) => /window\.RegexWorker/.test(s2) && /timeoutMs/.test(s2)],
    ['index.html', 'A14 index.html 引入了 tab-order.js',
      (s2) => /<script src="lib\/tab-order\.js">/.test(s2)],
  ],

  /* v0.10.4：商店图标认证修复 + makepri 绕开 + 全量 UI 审查的对比度/点击区修复。
   *
   * 【这一版的特殊性】改动大多在 CSS 与图标二进制里 —— 光看「文件在不在包内」
   * 查不出问题（CSS 一直在包里）。所以这里检查的是**具体规则与具体数值**：
   *   · CSS 里某个选择器是否真的改成了 --text-2（而不是还在 --text-3）
   *   · 图标的小尺寸是否真的换成了「木」（用白字像素占比区分笔画数）
   */
  '0.10.4': [
    /* ---- 图标（商店认证 10.1.1.11 的直接原因） ---- */
    ['css/app.css', 'B1 面包屑不再用 --text-3 且去掉 opacity 0.6',
      (s2) => /\.titlebar \.breadcrumb \{[^}]*color: var\(--text-2\)/.test(s2)
        && !/\.bc-sep \{[^}]*opacity: 0\.6/.test(s2)],
    ['css/app.css', 'B2 状态栏正常态不再被压成最浅色',
      /* 锁的是：.sb-val.ok 曾经是 --text-3（2.92:1），把「最常见的状态」
       * 变成最难看清的。改成 --text-2 后语义层级仍在，但可读了。 */
      (s2) => /\.sb-val\.ok \{ color: var\(--text-2\); \}/.test(s2)],
    ['css/app.css', 'B3 点击区已扩大（checkbox / switch）',
      (s2) => /label:has\(> \.checkbox\)/.test(s2)
        && /\.switch::before/.test(s2)],
    ['css/app.css', 'B4 整页空态里的按钮有上边距',
      (s2) => /\.placeholder-box \.btn \{ margin-top/.test(s2)],
    /* ---- 整页空态与面包屑 ---- */
    ['js/app.js', 'B5 「工具不存在」用 placeholder 并给返回入口',
      (s2) => /window\.ui\.placeholder\('alert', T\('tool\.notFound'\)/.test(s2)
        && /T\('tool\.backHome'\)/.test(s2)],
    ['js/app-views.js', 'B6 面包屑查不到就不 push（不再渲染空层级）',
      (s2) => /if \(m\) trail\.push/.test(s2) && /if \(t\) trail\.push/.test(s2)],
    ['js/i18n-dict.js', 'B7 中英都有 notFoundHint',
      (s2) => (s2.match(/'tool\.notFoundHint'/g) || []).length >= 2],
    ['js/i18n-dict.js', 'B8 设置页语言说明已精简且保留诚实边界',
      /* 锁的是：说明既不能长到撑高行（77 字→33 字），也不能丢掉
       * 「其余工具页正文仍为中文」这个诚实边界（test-tool-i18n 会校验）。 */
      (s2) => /'settings\.languageDesc': '界面文字与全部工具的名称、描述都跟随此设置；部分工具页正文仍为中文'/.test(s2)],
    /* ---- 其它被审查修掉的 ---- */
    ['js/ui.js', 'B9 kvGrid 标签用 --text-2',
      (s2) => /fontSize: '12px', color: 'var\(--text-2\)'/.test(s2)],
    ['js/tools/life.js', 'B10 日历表头与农历用 --text-2',
      (s2) => /color: 'var\(--text-2\)', fontWeight: 500/.test(s2)],
    ['js/tools/pdf-plus.js', 'B11 checkbox 已包进 label（整行可点）',
      (s2) => /h\('label', \{ class: 'form-label' \}, numOn/.test(s2)],
    ['js/tools/scheduled-backup.js', 'B12 定时备份的 checkbox 补了 class',
      (s2) => /type: 'checkbox', class: 'checkbox', id: 'bak-inc'/.test(s2)],
  ],

  /* 【B13~B16 为什么不在这里】那四个是**构建期脚本**（gen-icons / build-appx /
   * verify-appx-icons / check-store-ready），它们不参与运行，electron-builder
   * 不会把 scripts/ 打进 app.asar —— 放进包内检查必然报「产物里读不到该文件」。
   *
   * 改由 scripts/test-store-tooling.js 在仓库侧检查（那里能读到源文件）。 */

  /* v0.10.5：只有一处改动 —— 修 CI 会因为换行符而失败的 CH11 断言。
   *
   * 【为什么还要单独发一版】v0.10.4 的 tag 指向的提交里那个断言是坏的：
   * 本地 LF 换行时余量 29 字符、CI 的 CRLF 换行时余量只剩 1 字符，
   * 于是「本地全过、CI 挂」。tag 一旦推出去就不该移动，所以升版重发。
   *
   * 这一版的包内容与 v0.10.4 完全相同（只改了 scripts/ 里的测试文件，
   * 那个文件不进包）—— 所以检查项只有一条「包是新的、内容没退化」。 */
  '0.10.5': [
    /* 包内内容应与 v0.10.4 一致：图标是六边形、UI 修复都在。
     * 这里抽查三条最有代表性的，确认发包过程中没有丢东西。 */
    ['css/app.css', 'C1 图标仍为六边形方案（gen-icons 的产物已进包）',
      /* CSS 里没有图标，这条实际验的是「包里的 assets 是新的」——
       * 但 verify-appx-icons.js 已专门验图标，这里只确认 CSS 还是修复后的版本。 */
      (s2) => /\.placeholder-box \.btn \{ margin-top/.test(s2)],
    ['js/app.js', 'C2 「工具不存在」仍是 placeholder + 返回入口',
      (s2) => /window\.ui\.placeholder\('alert', T\('tool\.notFound'\)/.test(s2)],
    ['js/ui.js', 'C3 kvGrid 标签仍是 --text-2',
      (s2) => /fontSize: '12px', color: 'var\(--text-2\)'/.test(s2)],
  ],
  /* v0.10.7：商店包补中文语言声明 + 表格表头修复 + 启动项兜底。
   * 语言声明在 AppxManifest 里（asar 之外），由 check-store-ready 验；
   * 这里验打进 asar 的两处行为修复。0.10.6 因 CI 缺 winCodeSign 未发布，
   * 本版内容相同 + 构建链修复。 */
  '0.10.7': [
    ['js/ui.js', 'C1 表头真的挂进了 thead（R198 的核心修复）',
      (s2) => /thead\.appendChild\(trh\)/.test(s2)],
    ['lib/startup-inventory.js', 'C2 服务兜底保留 startMode 并过滤非 Auto',
      (s2) => /startMode/.test(s2) && /\.filter\(\(s\) => !s\.startMode \|\| \/\^auto\/i\.test\(s\.startMode\)\)/.test(s2)],
  ],
  /* v0.10.8：0.10.7 的标签指向 f5d3686，之后又落了 17 个修复提交，
   * 标签固定在旧提交上，用同一个号重发会让 CI 产物与标签对不上。
   * 所以升到 0.10.8，把 0.10.7 之后的所有修复一起带上。
   *
   * 这里挑三个「修了但很容易在打包时丢掉」的验证点：
   *   C1 排序不重建表头节点（键盘焦点保持）—— 0.10.7 只验了 thead 挂载，
   *      这次的 syncHead 是同一处代码的进一步修复
   *   C2 命令收藏删除兼容无 id 的旧数据 —— 老用户能不能删掉条目
   *   C3 敏感历史定期清理 —— 安全相关，只在 poll 里接上才有用 */
  '0.10.8': [
    ['js/ui.js', 'C1 排序不再重建表头（syncHead 保留节点与焦点）',
      (s2) => /function syncHead\(/.test(s2)],
    ['js/tools/launch.js', 'C2 命令收藏删除兼容无 id 的旧数据',
      (s2) => /x\.id === r\.id/.test(s2) && /x\.name === r\.name && x\.cmd === r\.cmd/.test(s2)],
    ['js/tools/security.js', 'C3 敏感历史在页面停留期间定期清理',
      (s2) => /Date\.now\(\) - lastSweepAt > 60000/.test(s2)],
  ],
  /* v0.10.9：功能上与 0.10.8 **完全相同**。
   *
   * 0.10.8 的 Release 挂在「Build appx」这一步：产物新鲜度检查在
   * 干净 runner 上找不到 makeappx.exe —— 它只查 electron-builder 缓存，
   * 而 build-appx.js 实际把工具复制到 %LOCALAPPDATA%\hehe-win-kits。
   * 修复在 03bc205，但 tag 已推送且 GitHub 拒绝 tag 强制更新
   * （--force-with-lease 对 tag 无效），所以升版本号重发。
   *
   * 因为代码与 0.10.8 一致，检查项也相同 —— 仍然验那三处，
   * 确保「为了修发版而升版」这个动作没有意外丢东西。 */
  '0.10.9': [
    ['js/ui.js', 'C1 排序不再重建表头（syncHead 保留节点与焦点）',
      (s2) => /function syncHead\(/.test(s2)],
    ['js/tools/launch.js', 'C2 命令收藏删除兼容无 id 的旧数据',
      (s2) => /x\.id === r\.id/.test(s2) && /x\.name === r\.name && x\.cmd === r\.cmd/.test(s2)],
    ['js/tools/security.js', 'C3 敏感历史在页面停留期间定期清理',
      (s2) => /Date\.now\(\) - lastSweepAt > 60000/.test(s2)],
  ],
  /* v0.11.3：0.11.x 系列的收口版（0.11.0 起步，中间 0.11.1/0.11.2
   * 是同一轮的多批修复）。挑三个「修了但最容易在打包时丢掉」的点：
   *
   *   C1 own-files.js 的三条判据 —— 图片压缩 / Office 预览的清理
   *      全靠它才有豁免；丢了就等于清理又静默失败（用户目录堆垃圾）
   *   C2 open-check.js 认出「系统自带但没固定 exe」—— 原来图片被误判成
   *      「没有能打开它的软件」，建议装个多余的看图工具
   *   C3 static-server.js 的路径逃逸检查 —— 安全关键，搬模块时最容易漏 */
  '0.11.3': [
    ['lib/own-files.js', 'C1 own-files 的「本次进程写出的路径」判据还在',
      (s2) => /function isOwn\(/.test(s2) && /function mark\(/.test(s2)],
    ['lib/open-check.js', 'C2 open-check 认出系统自带（没有固定 exe 也算可用）',
      (s2) => /app\.builtin/.test(s2)],
    ['ipc/static-server.js', 'C3 静态服务的路径逃逸检查还在',
      (s2) => /path\.resolve/.test(s2) && /startsWith/.test(s2)],
  ],
  /* v0.11.5：托盘菜单重构 + 超级拖拽的打开方式 + 启动快照加固。
   *
   * 挑的四条都是「改对了但打包时最容易退回去」的点：
   *
   *   C1 启动快照必须校验 ok === true 与完整形状
   *      旧实现只拒 ok === false，`{}` 会被当成成功快照 ——
   *      收藏/最近被空数组覆盖、高危能力被清空，而且不再走串行回退。
   *      这是**会静默清空用户数据**的一条，必须锁死。
   *
   *   C2 托盘快捷项清单集中在 lib/tray-actions.js
   *      主进程与设置页共用同一份表。如果被打回 main.js 里写死，
   *      就会出现「设置里能勾、菜单里没有」的分叉。
   *
   *   C3 「选择其他程序…」必须按数组取 filePaths
   *      系统文件对话框返回的是 filePaths 数组，旧代码按字符串判断，
   *      选中后总是恢复原值 —— 表现为「点了没反应」。
   *
   *   C4 自定义程序只在保存它的那类文件上生效
   *      这条是安全边界：不能让一个 exe 变成所有格式的打开方式。 */
  '0.11.5': [
    ['js/boot-apply.js', 'C1 启动快照要求 ok===true 且逐项校验形状',
      (s2) => /snap\.ok !== true/.test(s2) && /snap\.danger\.caps/.test(s2)],
    ['lib/tray-actions.js', 'C2 托盘快捷项清单在共享模块里（不是 main.js 写死）',
      (s2) => /module\.exports = api/.test(s2) && /defaultOn/.test(s2)],
    ['js/super-drop-parts.js', 'C3 「选择其他程序」按 filePaths 数组取结果（不是按字符串）',
      (s2) => /filePaths/.test(s2)],
    ['lib/super-drop-prefs.js', 'C4 打开方式偏好按格式收敛（自定义程序只对它那类生效）',
      (s2) => /function normalize\(/.test(s2) && /function set\(/.test(s2)],
  ],
  /* v0.11.6：历史账清理。检查项只锁「拆出去后仍然在包里、且关键兜底没被
   * 打回旧写法」的点 —— 拆模块最容易出现的不是功能写错，而是 main.js 忘了
   * require、或某个域被复制成两份。 */
  '0.11.6': [
    ['ipc/fs-backup.js', 'C1 备份域独立进包，且 copyTree 只有一份实现',
      (s2) => /function copyTree\(/.test(s2) && /CH\.FS\.COPY_TREE/.test(s2)
        && /activeCopyTrees/.test(s2)],
    ['ipc/system-tools.js', 'C2 WiFi/TTS/服务/电源域进包',
      (s2) => /CH\.TTS\.SPEAK/.test(s2) && /CH\.WIFI/.test(s2)
        && /CH\.POWER/.test(s2)],
    ['ipc/system-extra.js', 'C3 笔记 PDF/剪贴板图片/经典右键菜单域进包',
      (s2) => /CH\.NOTES\.PDF/.test(s2) && /CH\.CLIP\.SAVE_IMAGE/.test(s2)],
    ['lib/factory-reset.js', 'C4 删除失败必须改名兜底，且只留最近三份备份',
      (s2) => /function removePath\(/.test(s2) && /function moveToTrash\(/.test(s2)
        && /function pruneBackups\(/.test(s2) && /TRASH_MARK/.test(s2)],
    ['ipc/app-reset.js', 'C5 重置前清 trash、备份后 prune，退出可注入',
      (s2) => /cleanupTrash/.test(s2) && /pruneBackups/.test(s2)
        && /deps\.exit/.test(s2) && /deps\.relaunch/.test(s2)],
    ['main.js', 'C6 main.js 仍注册拆出去的域（含 fs-backup 的调用方）',
      (s2) => /require\('\.\/ipc\/system-tools'\)/.test(s2)
        && /require\('\.\/ipc\/system-extra'\)/.test(s2)
        && /require\('\.\/ipc\/system-basics'\)/.test(s2)
        && /require\('\.\/ipc\/window-manager'\)/.test(s2)
        && /require\('\.\/ipc\/content-search'\)/.test(s2)
        && /require\('\.\/ipc\/context-menu'\)/.test(s2)],
    ['js/app.js', 'C7 保活记录的清理/入场数组有类型水位（不会被静默丢弃）',
      (s2) => /cleanups: Function\[\], enters: Function\[\]/.test(s2)],
  ],
  '0.11.7': [
    ['js/auxwin/snip-2.js', 'D1 截图窗口包进 IIFE，且缺 src 不抛错',
      (s2) => /本文件由独立 HTML 页面加载/.test(s2) && /^\(function \(\) \{/m.test(s2)
        && /const srcParam = params\.get\('src'\)/.test(s2) && /if \(srcParam\)/.test(s2)],
    ['js/auxwin/ruler-2.js', 'D2 标尺窗口同样包进 IIFE',
      (s2) => /本文件由独立 HTML 页面加载/.test(s2) && /^\(function \(\) \{/m.test(s2)],
    ['js/auxwin/pin-2.js', 'D2b 贴图窗缺 src 时显示提示而不是抛错',
      (s2) => /if \(src\) \{/.test(s2) && /没有可显示的图片/.test(s2)],
    ['js/tools/media/audio-cut.js', 'D3 媒体页 T() 会把占位变量传给 TT',
      (s2) => /const T = \(zh, vars\) => TT\('audiocut', zh, vars\)/.test(s2)],
    ['js/tools/media/av-info.js', 'D4 媒体信息页 T() 同样转发变量',
      (s2) => /const T = \(zh, vars\) => TT\('avinfo', zh, vars\)/.test(s2)],
    ['js/tools/media/ffmpeg-setup.js', 'D5 FFmpeg 页 T() 同样转发变量',
      (s2) => /const T = \(zh, vars\) => TT\('ffmpegsetup', zh, vars\)/.test(s2)],
    ['js/tools/file-tools.js', 'D6 改名登记表初始化 done 字段（类型与运行时一致）',
      (s2) => /seq: i \+ 1, done: false/.test(s2)],
    ['js/ui.js', 'D7 弹窗参数有明确类型',
      (s2) => /function modal\(\{ title, body, foot, width, onClose \}\)/.test(s2)],
    ['js/ui-files.js', 'D7 文件列表参数有明确类型',
      (s2) => /function fileList\(\{ onChange, beforeRemove/.test(s2)],
  ],
  /* v0.12.3：本轮修的三件事里，最容易在打包时丢掉的两件（另一件「引导不自动
   * 弹」是行为变更，包内只要 onboarding.js 在就够了，由包内资产检查覆盖）。 */
  '0.12.3': [
    ['lib/dedupe-delete.js', 'E1 重复文件页删除防重入与进度（独立模块已进包）',
      (s2) => /function makeGuarded/.test(s2) && /function deleteFiles/.test(s2)],
    ['js/tools/file-tools.js', 'E2 两个删除入口共用同一份忙碌状态',
      (s2) => /DD\.makeGuarded\(deleteState, fn\)/.test(s2)
        && /guardedDelete\(\(\) => deleteIn\(g, 0\)\)/.test(s2)],
    ['lib/onboarding-entry.js', 'E3 设置 → 关于 的新手引导入口在包里',
      (s2) => /settings\.guideOpen/.test(s2)],
  ],
  /* v0.12.4：六项增强 + R246 复审修复。重点锁住「R246 修的 4 个 bug 不在包里复发」，
   * 以及六项新功能的纯逻辑模块确实进包（漏打包 = 启动就崩或功能整块消失）。 */
  '0.12.4': [
    ['lib/store-defaults.js', 'F1 store-defaults 唯一真相源在包里（R246 autostartBackup 类型错）',
      (s2) => /makeDefaultStore/.test(s2) && /autostartBackup/.test(s2)],
    ['lib/config-bundle.js', 'F2 config-bundle 的键类型由默认形状推导（不再手写 object）',
      (s2) => /typeOfKey/.test(s2) && /store-defaults/.test(s2)],
    ['js/job-indicator.js', 'F3 任务中心已运行时间由 startedAt 现算（不再读不存在的 elapsedSec）',
      (s2) => /it\.startedAt > 0/.test(s2) && /Date\.now\(\) - it\.startedAt/.test(s2)],
    ['lib/settings-extra.js', 'F4 导出配置包走 APP.GET_INFO 取 appVersion（不再读 state.appVersion）',
      (s2) => /APP\.GET_INFO/.test(s2)],
    ['lib/clip-exit.js', 'F5 退出清空剪贴板历史有 clipImgDir 路径守卫',
      (s2) => /clipImgDir/.test(s2) && /isClipImgPath|clip-img|\.png/i.test(s2)],
    ['lib/job-progress.js', 'F6 任务进度归一在包里（percentOf / idOf 两个导出）',
      (s2) => /function percentOf/.test(s2) && /function idOf/.test(s2)],
    ['lib/startup-report.js', 'F7 启动耗时报告模块在包里（normalize / withDeltas / slowest）',
      (s2) => /function normalize/.test(s2) && /function withDeltas/.test(s2) && /function slowest/.test(s2)],
    ['lib/env-health.js', 'F8 环境体检模块在包里（analyzePath / summarize / normPath）',
      (s2) => /function analyzePath/.test(s2) && /function summarize/.test(s2) && /function normPath/.test(s2)],
  ],
  '0.12.5': [
    ['lib/store-defaults.js', 'F1 store-defaults 唯一真相源在包里（R246 autostartBackup 类型错）',
      (s2) => /makeDefaultStore/.test(s2) && /autostartBackup/.test(s2)],
    ['lib/config-bundle.js', 'F2 config-bundle 的键类型由默认形状推导（不再手写 object）',
      (s2) => /typeOfKey/.test(s2) && /store-defaults/.test(s2)],
    ['js/job-indicator.js', 'F3 任务中心已运行时间由 startedAt 现算（不再读不存在的 elapsedSec）',
      (s2) => /it\.startedAt > 0/.test(s2) && /Date\.now\(\) - it\.startedAt/.test(s2)],
    ['lib/settings-extra.js', 'F4 导出配置包走 APP.GET_INFO 取 appVersion（不再读 state.appVersion）',
      (s2) => /APP\.GET_INFO/.test(s2)],
    ['lib/clip-exit.js', 'F5 退出清空剪贴板历史有 clipImgDir 路径守卫',
      (s2) => /clipImgDir/.test(s2) && /isClipImgPath|clip-img|\.png/i.test(s2)],
    ['lib/job-progress.js', 'F6 任务进度归一在包里（percentOf / idOf 两个导出）',
      (s2) => /function percentOf/.test(s2) && /function idOf/.test(s2)],
    ['lib/startup-report.js', 'F7 启动耗时报告模块在包里（normalize / withDeltas / slowest）',
      (s2) => /function normalize/.test(s2) && /function withDeltas/.test(s2) && /function slowest/.test(s2)],
    ['lib/env-health.js', 'F8 环境体检模块在包里（analyzePath / summarize / normPath）',
      (s2) => /function analyzePath/.test(s2) && /function summarize/.test(s2) && /function normPath/.test(s2)],
  ],
  '0.12.6': [
    ['js/tools/office.js', 'SEC1 办公 PDF 解析关闭 eval（isEvalSupported:false）',
      (s2) => /isEvalSupported\s*:\s*false/.test(s2)],
    ['js/tools/pdf-plus.js', 'SEC1b PDF 增强解析关闭 eval（isEvalSupported:false）',
      (s2) => /isEvalSupported\s*:\s*false/.test(s2)],
    ['preload.js', 'SEC2 preload 按页面角色收窄通道/事件白名单且拒绝未知页',
      (s2) => /PAGE_RULES/.test(s2) && /resolvePageRule/.test(s2) && /CHANNEL_DENIED/.test(s2)],
    ['lib/window-security.js', 'SEC3 权限白名单与缩略图夹取在包里',
      (s2) => /PERMISSION_ALLOWED/.test(s2) && /bindSessionPermissions/.test(s2) && /clampCaptureRect/.test(s2)],
    ['ipc/exec-process.js', 'SEC4 shell-command 门禁与 System32 直接命令白名单在包里',
      (s2) => /shell-command/.test(s2) && /DIRECT_EXEC_ALLOW/.test(s2) && /assertExecAllowed/.test(s2)],
    ['lib/ffmpeg-integrity.js', 'SEC5 FFmpeg 摘要校验与 zip 条目检查已拆出并进包',
      (s2) => /verifyDownloadedSha256/.test(s2) && /collectZipTargets/.test(s2)],
    ['ipc/media-ffmpeg.js', 'SEC5b FFmpeg 下载源固定并接入完整性与解压限制',
      (s2) => /FFMPEG_SOURCES/.test(s2) && /verifyDownloadedSha256/.test(s2) && /collectZipTargets/.test(s2)],
    ['ipc/static-server.js', 'SEC6 静态服务器校验 Host/Origin 并带 nosniff 响应头',
      (s2) => /isAllowedHost/.test(s2) && /isAllowedOrigin/.test(s2) && /X-Content-Type-Options/.test(s2)],
    ['lib/update-file.js', 'SEC7 更新安装强制校验 assetSha256',
      (s2) => /assetSha256/.test(s2) && /SHA-256/.test(s2)],
    ['lib/download.js', 'SEC8 下载入口与重定向只允许 http/https',
      (s2) => /assertHttpUrl/.test(s2)],
    ['ipc/snip.js', 'SEC9 截图落盘校验 PNG 数据格式与 32MB 上限',
      (s2) => /PNG data URL/.test(s2) && /32 \* 1024 \* 1024/.test(s2)],
    ['lib/super-drop-prefs.js', 'SEC10 superDropApps store:set 写入归一化拒绝子路径',
      (s2) => /normalizeStoreWrite/.test(s2)],
    ['lib/config-bundle.js', 'SEC10b 配置包导入导出归一化 superDropApps',
      (s2) => /normalizeSuperDropApps/.test(s2)],
  ],
  /* v0.12.7：0.12.6 之后的 R283–R301 收口 + 本版发版重打。
   * 挑的是「改了但最容易在打包时丢掉」的点：新增工具/双语词典、
   * 按需加载、语义状态、store 写入白名单、取消态误报与贴图兼容。 */
  '0.12.7': [
    ['js/tool-manifest.js', 'R291 懒加载清单含 120 个工具条目',
      (s2) => (s2.match(/"file":"js\/tools\//g) || []).length === 120],
    ['js/tool-loader.js', 'R291 工具页按清单依赖懒加载',
      (s2) => /function depsFor/.test(s2) && /function loadOne/.test(s2)
        && /window\.ToolLoader = \{ ensure, preload: ensure, depsFor, dictFor, DOMAIN_FOR_FILE \};/.test(s2)],
    ['index.html', 'R291 页面加载懒加载器与清单（tool-loader.js）',
      (s2) => /<script src="js\/tool-manifest\.js">/.test(s2)
        && /<script src="js\/tool-loader\.js">/.test(s2)],
    ['js/registry.js', 'R291 注册表接入按需加载（ensure）',
      (s2) => /ToolLoader|tool-loader/.test(s2)],
    ['js/tools/jwt-debug.js', 'R281 新增 JWT 调试器工具页',
      (s2) => /id:\s*'jwt-debug'/.test(s2) && /i18n:\s*true/.test(s2)],
    ['js/tools/cron-parser.js', 'R281 新增 Cron 表达式解析工具页',
      (s2) => /id:\s*'cron-parser'/.test(s2) && /i18n:\s*true/.test(s2)],
    ['js/tools/subnet-calc.js', 'R281 新增 IP/CIDR 子网计算工具页',
      (s2) => /id:\s*'subnet-calc'/.test(s2) && /i18n:\s*true/.test(s2)],
    ['lib/jwt-debug.js', 'R287/R297 JWT 验签返回结构化 bad-token 且算法表按自有属性判定',
      (s2) => /reason:\s*'bad-token'/.test(s2) && /Object\.create\(null\)/.test(s2)],
    ['lib/color-utils.js', 'R281 颜色转换器支持 CMYK/对比度/色板/色盲模拟',
      (s2) => /function parseCmyk/.test(s2) && /function simulateColorBlind/.test(s2)
        && /contrastRatio/.test(s2)],
    ['lib/yaml-codec.js', 'R297 YAML 块标量标记 literal 并产出互转',
      (s2) => /literal:\s*true/.test(s2) && /function parse/.test(s2) && /function stringify/.test(s2)],
    ['lib/toml-codec.js', 'R297 TOML 字符串/表编解码模块在包里',
      (s2) => /function parse/.test(s2) && /function stringify/.test(s2)
        && /function parseString/.test(s2)],
    ['lib/jsonpath.js', 'R297 JSONPath 过滤正则带 g/y 时重置 lastIndex',
      (s2) => /filter\.right\.value\.lastIndex = 0/.test(s2)],
    ['js/status.js', 'R284 状态语义挂 data-state（window.Status）',
      (s2) => /el\.setAttribute\('data-state'/.test(s2) && /window\.Status\s*=/.test(s2)],
    ['js/tab-keys.js', 'R283 标签栏键盘模型（role=tab / roving tabindex）',
      (s2) => /tab\.addEventListener\('keydown'/.test(s2) && /role/.test(s2)],
    ['lib/store-schema.js', 'R283 store 写入改白名单命名空间',
      (s2) => /NAMESPACES/.test(s2) && /function writableKeyParts/.test(s2)
        && /STORE_KEY_SUB/.test(s2)],
    ['lib/ui-format.js', 'R298/R298b UI 格式化模块拒绝 Infinity/负数并返回占位符',
      (s2) => /function fmtBytes/.test(s2) && /!isFinite\(n\) \|\| n < 0/.test(s2)
        && /Number\.isNaN\(d\.getTime\(\)\)/.test(s2)],
    ['lib/ui-table.js', 'R298 UI 表格模块保留表头并支持排序',
      (s2) => /thead\.appendChild\(trh\)/.test(s2) && /wrap\.refresh/.test(s2)],
    ['lib/search-highlight.js', 'R300 搜索高亮模块（highlightHit）',
      (s2) => /function highlightHit/.test(s2) && /out\.highlightHit/.test(s2)],
    ['lib/collect-links.js', 'R300 目录链接收集模块',
      (s2) => /createCollectLinks/.test(s2)],
    ['lib/hash-file.js', 'R300 多算法流式哈希模块',
      (s2) => /createHashFileMulti/.test(s2)],
    ['lib/sys-format.js', 'R300 启动时间格式化（fmtBoot）',
      (s2) => /function fmtBoot/.test(s2) && /out\.fmtBoot/.test(s2)],
    ['lib/settings-format.js', 'R300 快捷键错误文案助手',
      (s2) => /function hotkeyErrorText/.test(s2) && /out\.hotkeyErrorText/.test(s2)],
    ['lib/file-tools-util.js', 'R300 批量收尾助手（finishBatchOnPage）',
      (s2) => /finishBatchOnPage/.test(s2) && /canWriteOnPage/.test(s2)],
    ['lib/cmd-sanitize.js', 'R299 命令行错误脱敏独立模块',
      (s2) => /function sanitizeCmdError/.test(s2) && /module\.exports/.test(s2)],
    ['lib/dshow-parse.js', 'R299 dshow 设备解析独立模块',
      (s2) => /function parseDshowDevices/.test(s2) && /module\.exports/.test(s2)],
    ['js/tools/i18n.js', 'R293/R296 全部工具页接入双语词典（TT + 100% 覆盖）',
      (s2) => /root\.TT\s*=\s*tt/.test(s2) && /root\.ToolI18n\s*=\s*api/.test(s2)],
    ['ipc/snip.js', 'R301 截图贴图兼容 JPEG/GIF/WebP/BMP（先转 PNG 再严格校验）',
      (s2) => /normalizedDataUrl/.test(s2) && /jpe\?g\|gif\|webp\|bmp/.test(s2)
        && /32 \* 1024 \* 1024/.test(s2)],
    ['js/tools/media/video-press.js', 'R301 压制取消/正常完成按结果分支（不再写死 cancelled）',
      (s2) => /if \(r\.canceled\)/.test(s2) && /S\.set\(status, okN === total \? 'done' : 'error'/.test(s2)
        && /res\.canceled/.test(s2)],
    ['js/tools/media/av-convert.js', 'R301 转换取消条目标灰已取消且不计失败',
      (s2) => /if \(res\.canceled\)/.test(s2) && /!x\.ok && !x\.canceled/.test(s2)],
    ['js/tools/media/video-trim.js', 'R301 裁剪任务中心取消显示已取消而非失败',
      (s2) => /e\.code === 'CANCELLED'/.test(s2) && /S\.set\(status, 'cancelled'/.test(s2)],
    ['lib/file-tools-util.js', 'R301 批量收尾在页面已断开时不再写界面（canWriteOnPage）',
      (s2) => /pg\.isConnected !== false/.test(s2)],
  ],
  /* v0.12.8：R305 六项渲染层效率优化（懒加载、词典拆分、延迟设置、预加载、脏检查、有限并发）。 */
  '0.12.8': [
    ['js/tool-manifest.js', 'R305 保留 120 个工具清单条目',
      (s2) => (s2.match(/"file":"js\/tools\//g) || []).length === 120],
    ['js/lazy-libs.js', 'R305 懒加载组与设置延迟/收藏页/空闲预取',
      (s2) => /GROUPS/.test(s2) && /scheduleIdleFor/.test(s2) && /bindSettings/.test(s2)
        && /renderFavPage/.test(s2)],
    ['index.html', 'R305 首屏移除设置面板与批量收藏静态脚本并引入 lazy-libs',
      (s2) => /<script src="js\/lazy-libs\.js">/.test(s2)
        && !/<script src="lib\/settings-panel\.js">/.test(s2)
        && !/<script src="lib\/fav-batch\.js">/.test(s2)],
    ['js/tool-loader.js', 'R305 英文词典按域加载与 regex-worker 依赖',
      (s2) => /DOMAIN_FOR_FILE/.test(s2) && /dictFor/.test(s2)
        && /window\.ToolLoader = \{ ensure, preload: ensure, depsFor, dictFor, DOMAIN_FOR_FILE \};/.test(s2)],
    ['js/tools/i18n.js', 'R305 工具词典运行时精简为 define/tt/has',
      (s2) => /function define/.test(s2) && /root\.ToolI18n\s*=\s*api/.test(s2)],
    ['js/tools/i18n/filetools.js', 'R305 工具域词典拆分文件随包发布',
      (s2) => /define\('filetools'/.test(s2)],
    ['js/app.js', 'R305 设置延迟注册与空闲预加载接线',
      (s2) => /ensureSettings/.test(s2) && /scheduleIdleFor/.test(s2) && /renderFavPage\(page/.test(s2)],
    ['lib/settings-panel.js', 'R305 Markdown 懒加载 helper',
      (s2) => /ensureMarkdownLib/.test(s2) && /ensure\('markdown'\)/.test(s2)],
    ['lib/file-tools-util.js', 'R305 批量收集/有限并发/改名计划纯函数',
      (s2) => /out\.collectFiles/.test(s2) && /out\.runLimited/.test(s2) && /out\.buildRenamePlan/.test(s2)],
    ['js/tools/file-tools.js', 'R305 批量改后缀接入有限并发与纯函数计划',
      (s2) => /collectFiles\(/.test(s2) && /runLimited\(/.test(s2) && /buildRenamePlan\(/.test(s2)],
    ['js/tools/text-tools.js', 'R305 笔记自动保存脏检查',
      (s2) => /isDirty\(\)/.test(s2)],
    ['js/tools/op-history.js', '保留 R303 操作记录与撤销工具页',
      (s2) => /op-history|opHistory/.test(s2)],
    ['lib/net-diagnose.js', '保留 R303 网络体检与开机建议模块',
      (s2) => /diagnose|NO_INTERNET/.test(s2)],
    ['lib/home-guide.js', 'R312 首页新手引导卡模块随包发布',
      (s2) => /MAX_VIEWS\s*=\s*3/.test(s2) && /onboard\.homeGuide/.test(s2)],
    ['css/app.css', 'R312 分段按钮锁定 30px 与首页引导卡样式',
      (s2) => /\.btn-sm\.btn-seg/.test(s2) && /\.home-guide-grid/.test(s2)],
    ['lib/store-schema.js', 'R312 onboard.homeGuide 加入存储白名单',
      (s2) => /sub:\s*\['guide',\s*'homeGuide'\]/.test(s2)],
  ],
  /* v0.12.9：R312–R313 分段按钮锁高、发版预检命令、首页引导卡及可点击撤回入口/老用户跳过。 */
  '0.12.9': [
    ['lib/home-guide.js', 'R313 首页引导卡含老用户跳过、可点击撤回链接与状态逻辑',
      (s2) => /hasUsage/.test(s2) && /home-guide-link/.test(s2) && /guideUndoHistory/.test(s2)
        && /MAX_VIEWS\s*=\s*3/.test(s2)],
    ['js/app.js', 'R313 首页挂载引导卡并支持 settings.section 跳转',
      (s2) => /HomeGuide\.mount\(guideSlot\)/.test(s2) && /view\.section\)\s*settingsSection/.test(s2)],
    ['css/app.css', 'R313 分段按钮锁高与引导卡可点击链接样式',
      (s2) => /\.btn-sm\.btn-seg/.test(s2) && /\.home-guide-link/.test(s2) && /\.home-guide-grid/.test(s2)],
    ['lib/store-schema.js', 'R313 onboard.homeGuide 在存储白名单内',
      (s2) => /sub:\s*\['guide',\s*'homeGuide'\]/.test(s2)],
    ['index.html', 'R313 首页引导卡脚本随页面加载',
      (s2) => /<script src="lib\/home-guide\.js"><\/script>/.test(s2)],
    ['js/ui-files.js', 'R319 分批渲染下按序号取行：rowAt 复用 rows 表并支持 peekRow',
      (s2) => /function rowAt\(i\) \{ return items\[i\] \? rows\[i\] \|\| \(rows\[i\] = makeRow\(items\[i\], i\)\) : null; \}/.test(s2)
        && /function peekRow\(i\)/.test(s2)],
    ['js/tools/hash.js', 'R319 哈希在飞进度按路径保留，行未建好时由 rowEnd 补画',
      (s2) => /const inflight = new Map\(\);/.test(s2) && /paintProgress/.test(s2)],
  ],

  /* v0.14.3：生产窗口启用 sandbox:true 并加载单文件 preload.bundle.js，修复标尺/贴图窗误用 __dirname。 */
  '0.14.3': [
    ['preload.bundle.js', 'R325 单文件 sandbox preload 已随包发布且内置通道白名单',
      (s2) => /resolvePageRule/.test(s2) && /CHANNEL_DENIED/.test(s2) && !/require\(['"]\.\/lib\/(?:channels|expr-eval)/.test(s2)],
    ['main/ipc-register.js', 'R325 工具窗口 preload.bundle.js + sandbox:true',
      (s2) => /preload\.bundle\.js/.test(s2) && /sandbox:\s*true/.test(s2) && !/sandbox:\s*false/.test(s2)],
    ['ipc/snip.js', 'R325 截图窗口 preload 路径修正为上级目录 bundle 且启用 sandbox',
      (s2) => /path\.join\(__dirname,\s*'\.\.',\s*'preload\.bundle\.js'\)/.test(s2) && /sandbox:\s*true/.test(s2)],
    ['ipc/window-manager.js', 'R325 标尺/贴图窗口改用 appDir 拼 bundle 路径且启用 sandbox',
      (s2) => /path\.join\(appDir,\s*'preload\.bundle\.js'\)/.test(s2) && !/__dirname/.test(s2)
        && !/sandbox:\s*false/.test(s2)],
  ],

  /* v0.14.2：高危 IPC 统一参数校验、全仓代码健康棘轮、PDF.js 所有入口关闭 eval。 */
  '0.14.2': [
    ['lib/ipc-schemas.js', 'R324 高危 IPC 通道统一参数校验',
      (s2) => /function validateArgs\(channel, args\)/.test(s2) && /BAD_KEYS/.test(s2)],
    ['main/ipc-runtime.js', 'R324 统一 handle 包装层接入 validateArgs',
      (s2) => /validateArgs\(ch, args\)/.test(s2) && /argCheck\.code/.test(s2)],
    ['js/super-drop-parts.js', 'R324 拖入 PDF 预览同样关闭 eval',
      (s2) => /getDocument\(\{ data: bytes, isEvalSupported: false \}\)/.test(s2)],
  ],

  /* v0.14.1：.ts 内容嗅探消歧、高危 IPC 参数补闸。 */
  '0.14.1': [
    ['lib/ts-sniff.js', 'R323 .ts 按 188 字节同步字节区分 MPEG-TS 与 TypeScript 源码',
      (s2) => /function isMpegTs/.test(s2) && /function kindFromBytes/.test(s2) && /188/.test(s2)],
    ['dist-renderer/core.min.js', 'R323 核心包已包含 TsSniff',
      (s2) => /TsSniff/.test(s2)],
    ['ipc/system-tools.js', 'R323 sc 服务名参数校验', (s2) => /服务名无效/.test(s2)],
    ['ipc/fs-ops.js', 'R323 showItemInFolder 仅接受绝对路径', (s2) => /shell\.showItemInFolder\(p\.trim\(\)\)/.test(s2)],
    ['ipc/sys-info.js', 'R323 hosts 写入仅接受文本', (s2) => /hosts 内容必须是文本/.test(s2)],
  ],

  /* v0.14.0：启动壳与核心打包、主进程模块化、2D 画布 helper、定时任务看门狗、页面生命周期接线。 */
  '0.14.0': [
    ['main/ipc-runtime.js', 'R321 高风险 IPC 通道走 CAP_GATED_CHANNELS 懒查表',
      (s2) => /const CAP_GATED_CHANNELS = new Proxy/.test(s2) && /CAP_GATED_CHANNELS\[ch\]/.test(s2)],
    ['lib/canvas-2d.js', 'R321 渲染层 2D 画布统一入口（UMD，挂 window.Canvas2d）',
      (s2) => /g\.Canvas2d = api/.test(s2) && /function get\(canvas\)/.test(s2)],
    ['ipc/scheduler.js', 'R321 定时清理/备份带超时看门狗与 token 所有权',
      (s2) => /function armSchedWatchdog/.test(s2) && /function endSchedBusy/.test(s2)],
    ['js/tools/chain.js', 'R321 链条运行接入 PageLifecycle.beginRun',
      (s2) => /lcchain\.beginRun\(\)/.test(s2) && /isRunStale/.test(s2)],
    ['main/window-shell.js', 'R322 主窗口加载 index.bundled.html 静态启动壳',
      (s2) => /loadFile\('index\.bundled\.html'\)/.test(s2)],
    ['index.bundled.html', 'R322 静态启动壳在核心包之前渲染', (s2) => /id="boot-shell"/.test(s2) && /dist-renderer\/core\.min\.js/.test(s2)],
  ],
  /* v0.13.0：质量收口——启动崩溃判定/解压独占建文件/设置更新检查/保活复用拆分后的关键实现仍在产物内。 */
  '0.13.0': [
    ['main.js', 'R320 启动崩溃会话判定与 runCmd 输出解码/失败处理仍在产物内',
      (s2) => /function markCrashSession\(\)/.test(s2) && /function decodeRunOutput\(/.test(s2)
        && /function runCmdFailure\(/.test(s2)],
    ['ipc/fs-ops.js', 'R320 zip 解压用独占创建避免同名覆盖且解压条目走统一 helper',
      (s2) => /function openExclusiveExtractFile\(parentAbs, name\)/.test(s2)
        && /await openExclusiveExtractFile\(parentAbs, name\)/.test(s2)
        && /async function extractZipEntry\(en, env\)/.test(s2)],
    ['lib/settings-panel.js', 'R320 设置通用分区拆分为小函数且更新检查清理函数保留',
      (s2) => /async function drawGeneralBasics\(body, token\)/.test(s2)
        && /async function beginUpdateDownload\(r\)/.test(s2)
        && /async function runUpdateCheck\(\)/.test(s2)],
    ['js/app.js', 'R320 保活复用与统一 pending 消费拆分 helper 仍在产物内',
      (s2) => /function restoreKeepAliveView\(v, pageKey\)/.test(s2)
        && /function finishKeepAliveView\(v, rec\)/.test(s2)
        && /PasteDrop\.consumePending\(rec\.el, v\.toolId\)/.test(s2)],
  ],
};

const CHECKS = CHECKS_BY_VERSION[version];
if (!CHECKS) {
  console.log('没有为版本 ' + version + ' 定义检查项。已定义：' + Object.keys(CHECKS_BY_VERSION).join(', '));
  process.exit(2);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hehe-verify-'));
try {
  execFileSync(Z7, ['e', ZIP, '-o' + tmp, '-r', 'app.asar', '-y'], { stdio: 'pipe' });
  const asarPath = path.join(tmp, 'app.asar');
  if (!fs.existsSync(asarPath)) {
    console.log('zip 里没找到 app.asar');
    process.exit(1);
  }
  console.log('产物：hehe-toolbox-' + version + '-win-x64.zip');
  console.log('已解出 app.asar: ' + (fs.statSync(asarPath).size / 1048576).toFixed(1) + ' MB\n');

  const asar = require(path.join(ROOT, 'node_modules', '@electron', 'asar'));

  /* asar 内路径是「反斜杠分隔、无前导分隔符」形式（js\tools\x.js）。
   * 三种拼法都试，避免因分隔符差异误报"读不到"。 */
  function readFromAsar(rel) {
    for (const p of [rel, rel.split('/').join('\\'), rel.replace(/^[\\/]+/, '').split('/').join('\\')]) {
      try { return asar.extractFile(asarPath, p).toString('utf8'); } catch (e) { /* 换下一种 */ }
    }
    return null;
  }
  /* css/app.css 是指向 css/app/*.css 的入口；检查项要验的是完整样式规则。 */
  function readFromAsarExpanded(rel, seen) {
    const raw = readFromAsar(rel);
    if (raw == null || !rel.endsWith('.css') || raw.indexOf('@import') < 0) return raw;
    const visited = seen || new Set([rel]);
    return raw.replace(/^[ \t]*@import\s+url\(\s*["']?([^"')]+)["']?\s*\)\s*;[ \t]*$/gm, (line, ref) => {
      const child = path.posix.normalize(path.posix.join(path.posix.dirname(rel), ref.trim()));
      if (visited.has(child)) return line;
      visited.add(child);
      const body = readFromAsarExpanded(child, visited);
      return body == null ? line : body;
    });
  }

  let pass = 0, fail = 0;
  for (const [rel, label, test] of CHECKS) {
    const src = readFromAsarExpanded(rel);
    /* 产物里读不到被检文件 = 该文件没被打进去（files 白名单漏项/旧产物），
     * 这是打包失败，不是「环境不满足」。R24-08 前这里记 SKIP 并 exit 0。 */
    if (src == null) {
      console.log('FAIL  ' + rel.padEnd(26) + label + '（产物里读不到该文件）');
      fail++;
      continue;
    }
    const ok = test(src);
    if (ok) pass++; else fail++;
    console.log((ok ? 'PASS  ' : 'FAIL  ') + rel.padEnd(26) + label);
  }
  console.log('\n产物校验: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
} finally {
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 临时目录清不掉不影响判定 */ }
}
