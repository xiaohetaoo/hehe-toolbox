'use strict';
/* lib/settings-panel.js 的行为测试。
 *
 * ============ 这个模块从哪来 ============
 * 从 js/app.js 拆出的设置页（831 行、9 个函数）。之前判定"不可拆"，
 * 用 espree 精确算出依赖后（25 不可变 + 5 可变）才做成。
 *
 * ============ 锁什么 ============
 * 拆出来的最大风险是「跨域状态传成了快照」：
 *   · settingsSection 传值 → 切标签内容不变（实测宽度全是 539）
 *   · settingsSection 只写本地副本 → 分区跳转丢失（点「高危」仍停在「通用」）
 * 这两条都是真实发生过的，所以必须有测试盯着。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

let pass = 0, fail = 0;
const t = (name, fn) => {
  try { fn(); console.log('PASS  ' + name); pass++; }
  catch (e) { console.log('FAIL  ' + name + '  -> ' + (e && e.message)); fail++; }
};

const ROOT = path.resolve(__dirname, '..');
const harness = require('./lib/harness');
/* R411 把托盘/外观/高危/数据等分区拆到 lib/settings-sections.js；
 * 本测试既要在 vm 里加载两段 UMD，也要对合并源码做结构断言。 */
const SRC = harness.readText('lib/settings-sections.js') + '\n' + harness.readText('lib/settings-panel-history.js') + '\n' + fs.readFileSync(path.join(ROOT, 'lib', 'settings-panel.js'), 'utf8');
const stripped = harness.stripComments(SRC);
const depsStripped = harness.stripComments(harness.readText('lib/settings-deps.js') + '\n' + harness.readText('lib/settings-deps-helpers.js') + '\n' + harness.readText('lib/settings-deps-apps.js'));
const catalogFlowStripped = harness.stripComments(harness.readText('lib/catalog-install-flow.js'));

/* ---- 加载模块到受控环境 ---- */
function load() {
  const sandbox = { module: { exports: {} }, console };
  sandbox.exports = sandbox.module.exports;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'settings-panel.js' });
  return sandbox.module.exports;
}

t('SP1 UMD 双环境导出（浏览器与 Node 都能拿到）', () => {
  /* 锁的是：只写 module.exports → 浏览器报 "module is not defined" → 整页白屏。
   * 这个坑项目里踩过（lib/sort-tools.js 同款）。 */
  assert.ok(/typeof module === 'object'/.test(SRC), '缺 module 分支');
  assert.ok(/SettingsPanel/.test(SRC), '缺挂到全局的分支');

  const api = load();
  assert.strictEqual(typeof api, 'object');
  assert.strictEqual(typeof api.register, 'function', 'register 没导出');
});

t('SP2 register 是函数，返回设置入口', () => {
  const api = load();
  assert.strictEqual(typeof api.register, 'function');
  /* 不实际调用（它需要 30+ 依赖）；只验签名 */
  assert.strictEqual(api.register.length, 1, 'register 应只收一个 ctx');
});

t('SP3 导出包含 openSettings 与 renderSettings（app.js 只用这两个）', () => {
  /* 锁的是：导出名写错 → app.js 解构到 undefined → 点设置没反应。 */
  /* 只能源码断言：真要调用需 30 个依赖的桩，成本高于收益。
   * 锁的是「返回对象里有这两个名字」这一结构事实。 */
  const returns = [...stripped.matchAll(/return \{([\s\S]*?)\};/g)];
  const ret = returns[returns.length - 1];
  assert.ok(ret, '找不到 return 语句');
  assert.ok(/openSettings/.test(ret[1]), 'return 缺 openSettings');
  /* 锁的是：导出名写错 —— app.js 解构到 undefined，点设置没反应。
   * 只能源码断言：真要调用需 30 个依赖的桩，成本高于收益；
   * 这里锁的是「返回对象里有这两个名字」这一结构事实。 */
  assert.ok(/renderSettings/.test(ret[1]), 'return 缺 renderSettings');
});

t('SP4 settingsSection 走 setter（不能只写本地副本）', () => {
  /* 锁的是：本轮真实踩过的 bug —— openSettings 里直接写本地变量，
   * 结果点「高危功能」跳转后仍停在「通用」。判据：赋值旁边必须调 setter。 */
  assert.ok(/settingsSectionSetter\s*\(/.test(stripped),
    'settingSection 没有调用 setter —— 分区跳转会丢失');
  /* 锁的是：侧栏切换只写本地副本、不写 setter —— 开启高危功能触发
   * refresh() 后 renderSettings 从 app.js 取回 'general'，用户被弹回
   * 「通用」。这是本轮用户反馈的真实回归，不能只测「某处有 setter」。 */
  assert.ok(/item\.addEventListener\('click'[\s\S]{0,500}settingsSectionSetter\s*\(/.test(stripped),
    '侧栏切换只改本地副本，refresh 后会弹回通用');
});

t('SP5 三个跨域状态是 getter 注入（不是传值）', () => {
  /* 锁的是：传值只是快照。绘制是异步的，快照会让「切了标签但内容不变」
   * —— 实测六个标签的内容宽度全是 539。 */
  assert.ok(/settingsSectionGetter/.test(stripped), '缺 settingsSectionGetter');
  assert.ok(/currentAccentGetter/.test(stripped), '缺 currentAccentGetter');
  /* 锁的是：模块缺了某个必要结构 —— 具体后果见本条断言的消息。
   * 只能源码断言：这些是结构事实，行为上难以直接观察。 */
  assert.ok(/langGetter/.test(stripped), '缺 langGetter');
});

t('SP6 renderSettings 开头会同步跨域状态', () => {
  /* 锁的是：有 getter 但不在绘制前调用它 —— 那就等于没用。 */
  const m = /function renderSettings\(page\)\s*\{([\s\S]{0,300})/.exec(stripped);
  assert.ok(m, '找不到 renderSettings');
  assert.ok(/syncCrossState\s*\(/.test(m[1]),
    'renderSettings 开头没有 syncCrossState() —— getter 形同虚设');
});

t('SP7 局部状态 move 过来了（drawToken / focusDangerCap）', () => {
  /* 锁的是：搬家时把这两个的声明留在 app.js，模块内未定义 → 整个设置页崩。
   * AST 核实过它们只在设置页内使用，所以声明跟着搬。 */
  assert.ok(/let drawToken = 0/.test(stripped), 'drawToken 声明没搬过来');
  assert.ok(/let focusDangerCap = null/.test(stripped), 'focusDangerCap 声明没搬过来');
});

t('SP8 防竞态判据仍在（token !== drawToken）', () => {
  /* 锁的是：R24-33 —— 慢 IPC 下切走分区，回调仍改已丢弃的 DOM。
   * 这个判据有好几处，少一处就有一处会写到过期的卡片上。 */
  const hits = (stripped.match(/token !== drawToken/g) || []).length;
  assert.ok(hits >= 5, '防竞态判据只有 ' + hits + ' 处，应有 5+ 处');
});

t('SP9 各分区绘制函数都在（含超级拖拽与依赖安装）', () => {
  const FNS = ['drawGeneral', 'drawTray', 'drawSuperDrop', 'drawDeps', 'drawDefaults', 'drawAppearance', 'drawDanger',
    'drawData', 'drawCrashSection', 'drawAbout'];
  for (const f of FNS) {
    /* 锁的是：搬家时漏掉某个分区绘制函数 —— 那个标签点开是空白。
     * 只能源码断言：调用它要构造完整 DOM 与 30 个依赖的桩，成本过高；
     * 这里锁的是「函数存在」这一结构事实，行为由 check-regressions 覆盖。 */
    assert.ok(new RegExp('function ' + f + '\\s*\\(').test(stripped), '缺 ' + f);
  }
});

t('SP10 index.html 引入了 settings-panel.js 且在 app.js 之前', () => {
  /* 锁的是：模块在包里但页面没引 → window.SettingsPanel 是 undefined，
   * 设置页静默失效。现改为首次打开设置时由 LazyLib 的 settings 组按序加载。 */
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const iLazy = html.indexOf('<script src="js/lazy-libs.js">');
  const iApp = html.indexOf('<script src="js/app.js">');
  assert.ok(iLazy >= 0, 'index.html 没引入 js/lazy-libs.js');
  assert.ok(iApp >= 0, 'index.html 没引入 app.js');
  assert.ok(iLazy < iApp, 'lazy-libs.js 必须在 app.js 之前');
  /* 锁的是：设置面板回到首屏同步解析，拖慢启动。 */
  assert.ok(!html.includes('<script src="lib/settings-panel.js">'), 'settings-panel.js 应延迟到首次打开设置时加载');
  const LazyLib = require('./lib/tool-manifest-helper').loadLazyLib();
  /* 锁的是：settings 组漏配或顺序错（config-bundle/settings-extra 必须先于 settings-panel）。 */
  assert.deepStrictEqual([...LazyLib.GROUPS.settings],
    ['lib/file-kind.js', 'lib/app-catalog.js', 'lib/super-drop-prefs.js',
      'lib/config-bundle.js', 'lib/env-health.js', 'lib/startup-report.js', 'lib/dependency-catalog.js',
      'lib/settings-spec.js', 'lib/tray-actions.js', 'lib/settings-format.js', 'lib/onboarding-state.js',
      'lib/onboarding-entry.js', 'lib/settings-extra-pure.js', 'lib/settings-extra.js', 'lib/settings-deps-apps.js', 'lib/settings-deps-helpers.js', 'lib/settings-deps.js', 'lib/settings-feedback.js', 'lib/catalog-install-flow.js', 'lib/settings-sections.js', 'lib/settings-panel-history.js', 'lib/settings-panel.js', 'js/onboarding.js']);
  for (const f of ['settings-spec.js', 'tray-actions.js', 'settings-format.js', 'dependency-catalog.js']) {
    /* 锁的是：设置页专用库被重新放回首屏，拖慢冷启动。 */
    assert.ok(!html.includes('<script src="lib/' + f + '">'), f + ' 应延迟到首次打开设置时加载');
  }
});

t('SP11 app.js 只解构两个入口（不多拿未用的）', () => {
  /* 锁的是：多解构 drawXxx → 触发 no-unused-vars。
   * 设置面板改为首次打开时由 LazyLib.bindSettings 注册，app.js 只暴露入口，不再解构内部函数。 */
  const app = harness.src('js/app.js');
  assert.ok(/LazyLib\.bindSettings\(settingsCtx/.test(app), 'app.js 没有通过 LazyLib 延迟注册设置面板');
  /* 锁的是：settings 面板延迟注册的接线被改回顶层同步解构。 */
  assert.ok(!/const \{ openSettings, renderSettings \} = settings/.test(app), 'app.js 不应再解构设置内部入口');
  /* 锁的是：软件库页首次打开设置时需要等待模块加载，App 必须导出 ensureSettings。 */
  assert.ok(/ensureSettings/.test(app), 'app.js 应导出 ensureSettings 供软件库首次打开设置时等待');
});

t('SP12 模块不碰 Node 专有 API（要能在浏览器里跑）', () => {
  /* 锁的是：搬家时顺手 require('fs') —— 浏览器里直接报错。
   * 这个模块是纯渲染层，不该有 Node 依赖。 */
  const BAD = ['require(\'fs\')', 'require("fs")', 'require(\'path\')', 'process.cwd', '__dirname'];
  for (const b of BAD) {
    assert.ok(!stripped.includes(b), '设置了 Node 专有 API：' + b);
  }
});

t('SP13 托盘分区渲染勾选并调用保存通道', () => {
  /* 锁的是：设置页没有托盘分区绘制函数，点导航会空白；或保存后没有
   * 发 SET_TRAY_ACTIONS，托盘菜单不会即时刷新。 */
  assert.ok(/function drawTray\s*\(/.test(stripped), '缺 drawTray');
  assert.ok(/settings\.trayActions/.test(stripped), '没有读写 settings.trayActions');
  /* 锁的是：设置页保存后没有发 SET_TRAY_ACTIONS，托盘菜单不会即时刷新。 */
  assert.ok(/SET_TRAY_ACTIONS/.test(stripped), '保存后没有通知主进程重建托盘');
});

t('SP14 依赖安装页复用既有检测/安装通道，并为压缩包列出备选软件', () => {
  /* 锁的是：依赖页自己另起一套安装器（参数/版本与超级拖拽分叉），
   * 或压缩包卡又退回只显示 7-Zip、用户看不到 Bandizip / 360压缩。 */
  /* 锁的是：依赖页整个函数被误删，导航点了只剩空白。 */
  assert.ok(/function drawDeps\s*\(/.test(stripped), '缺 drawDeps');
  /* 锁的是：依赖页没有读取依赖清单，卡片永远画不出来。 */
  assert.ok(/DependencyCatalog/.test(depsStripped), '依赖页没有读取 DependencyCatalog');
  /* 锁的是：依赖页另写一套 FFmpeg 下载参数，与工具页版本/源漂移。 */
  assert.ok(/FFMPEG\.DOWNLOAD/.test(depsStripped), '依赖页没有复用 FFmpeg 下载通道');
  /* 锁的是：依赖页另写一套 winget 安装器，与超级拖拽的安装结果分叉。 */
  assert.ok(/SUPER\.INSTALL/.test(catalogFlowStripped), '依赖页没有复用软件安装通道');
  /* 锁的是：压缩包卡退回只显示 7-Zip，Bandizip/360压缩 用户看不到。 */
  assert.ok(/sdg-app-row/.test(depsStripped), '压缩包卡没有渲染可选软件行');
  /* 锁的是：压缩包备选只是文字，没有接入安装按钮，未安装时用户无补救入口。 */
  assert.ok(/appId === kind\.appId/.test(depsStripped) && /installCatalogApp\(/.test(depsStripped),
    '压缩包备选没有接入安装按钮');
  /* 锁的是：只按固定路径判 LibreOffice，装了 Microsoft Office 的机器被误报缺核心依赖。 */
  assert.ok(/OFFICE\.STATUS/.test(depsStripped), '依赖页没有识别 Microsoft Office 替代引擎');
  /* 锁的是：SuperDrop 检测已经找到 LibreOffice，但依赖页只看 office 对象，
   * 结果把已安装的 LibreOffice 又报成「未就绪」。 */
  assert.ok(/detected\.libreoffice\s*\|\|/.test(depsStripped), 'LibreOffice 固定路径命中时仍被判缺依赖');
  /* 锁的是：把 app.builtin 当成「一定已安装」。Word/Excel/3D 查看器也标了
   * builtin（表示没有独立安装包），但机器上完全可能没装；设置页若把它显示成
   * 「系统自带」，用户会以为能打开，拖进去才发现没反应。只有 alwaysAvailable
   * （例如 Windows 照片）才是不依赖安装路径也一定在的系统能力。 */
  /* 锁的是：builtin 不等于已安装，不能把 Word/Excel 谎报成系统自带。 */
  assert.ok(!/app\.alwaysAvailable\s*\|\|\s*app\.builtin/.test(depsStripped),
    '设置页把 builtin 误当成已安装，会谎报 Word/Excel 等软件存在');
  /* 锁的是：alwaysAvailable 这条系统能力判断不能被这次改动误删。 */
  assert.ok(/app\.alwaysAvailable/.test(depsStripped), '设置页没有保留 alwaysAvailable 的系统能力判断');
});

t('SP15 高危横幅跟随真实开关状态（不能永远写“未启用”）', () => {
  /* 锁的是：用户开启任意高危能力后回到设置页，横幅仍显示「未启用」，
   * 让人误以为开关没生效。横幅必须在拿到 DANGEROUS.LIST 之后按
   * enabled 数量选择文案。 */
  assert.ok(/const enabledCount = caps\.filter\(\(c\) => c && c\.enabled\)\.length/.test(stripped),
    '没有统计已启用数量');
  /* 锁的是：部分/全部启用时不能继续套用“默认关闭”的文案。 */
  assert.ok(/danger\.partial/.test(stripped) && /danger\.allEnabled/.test(stripped),
    '缺少部分启用/全部启用的文案分支');
  /* 锁的是：部分启用要有自己的说明，否则横幅标题与正文互相矛盾。 */
  assert.ok(/danger\.partialText/.test(stripped),
    '部分启用时仍复用“默认关闭”的说明会自相矛盾');
});

t('SP16 超级拖拽搜索：支持带点后缀，并且无结果时给出提示', () => {
  /* 锁的是两个真实使用路径：
   *   · 用户从文件名复制 “.mp4” 粘进搜索框，原实现拿 “.mp4” 去匹配 “mp4”，
   *     结果整个网格消失、看起来像搜索坏了；
   *   · 搜不到时只留下空白区域，没有任何“没有匹配项”的反馈。 */
  /* 锁的是：用户从文件名复制 “.mp4” 最自然的输入必须能搜到。 */
  assert.ok(/replace\(\s*\/\^\[\\s\.\]\+\//.test(depsStripped),
    '搜索词没有剥掉前导点');
  /* 锁的是：搜不到时要给出明确空状态，不能只留一片空白。 */
  assert.ok(/settings\.superDropNoMatch/.test(depsStripped), '缺少无匹配结果提示');
  /* 锁的是：空状态必须随过滤结果显隐，不能一直显示。 */
  assert.ok(/noMatch\.style\.display\s*=\s*visible\s*\?/.test(depsStripped),
    '无匹配提示没有随过滤结果显隐');
});

t('SP17 保活上限保存失败时回滚到上一次成功值', () => {
  /* 锁的是：change 事件触发时 select.value 已经是新值；若直接把它当
   * previous，保存失败后只是把新值再赋一遍，界面和实际上限都没回滚。 */
  assert.ok(/let kaCurrent = kaSel\.value/.test(stripped),
    '没有单独记住上次成功应用的保活上限');
  /* 锁的是：回滚值必须来自上一次成功值，不能读 change 里已经被浏览器
   * 改成新值的 select.value。 */
  assert.ok(/const previous = kaCurrent/.test(stripped),
    '回滚值仍在 change 事件里读 select.value，拿到的是新值');
  /* 锁的是：保存成功后要更新“上一次成功值”，否则第二次失败会退到更早的值。 */
  assert.ok(/kaCurrent = String\(n\)/.test(stripped),
    '保存成功后没有更新上次成功值');
});

t('SP18 全局快捷键写盘失败时回滚主进程与输入框', () => {
  /* 锁的是：主进程已注册新快捷键、但 store 写盘失败时，只弹错误而不回滚，
   * 用户会以为保存失败却仍能用新键，重启后又悄悄回到旧键。
   * R456 把校验/回滚抽到 lib/settings-feedback.js，断言跟着实现走。 */
  const fbStripped = harness.stripComments(harness.readText('lib/settings-feedback.js'));
  assert.ok(/const previous = getPrev\(\)/.test(fbStripped)
    && /APP\.SET_HOTKEY, v\)/.test(fbStripped)
    && /APP\.SET_HOTKEY, previous/.test(fbStripped)
    && /hkInput\.value = previous/.test(fbStripped)
    && /settings\.hotkeySaveFail/.test(fbStripped),
    '快捷键写盘失败后没有同时回滚主进程、输入框并提示');
  /* 锁的是：主进程返回 ok=false 或 IPC 直接抛错时，输入框还停在未生效的
   * 新组合键上，用户会以为已经换键。两条失败路径都要回滚。 */
  assert.ok((fbStripped.match(/hkInput\.value = previous/g) || []).length >= 2,
    '快捷键注册失败时输入框没有回滚');
  /* 锁的是：校验时必须把所有动作按“自定义值或默认值”补全，漏掉默认项
   * 会把“另一个动作占用默认键”的冲突放过去。 */
  assert.ok(/for \(const a of HKEY_ACTIONS\)[\s\S]{0,120}hkMap\[a\.id\] \|\| a\.def/.test(stripped)
    && /win\.Hotkey\.validate\(trial\)/.test(stripped)
    && /hotkeyErrorText\(vh\.errors\)/.test(stripped),
    '快捷键保存/恢复默认前没有补全全部默认键做撞键校验');
});

t('SP19 更新历史首个版本不能在 DOM 连接前就发起读取', () => {
  /* 锁的是：details 在 modal body 回调里才挂 DOM；同步 fill() 遇到快速
   * IPC 返回时 content.isConnected 还是 false，结果会被丢掉，首个版本
   * 永远停在「正在读取」。必须延后到调用栈结束。 */
  assert.ok(/setTimeout\(fill, 0\)/.test(stripped),
    '更新历史仍在 DOM 连接前同步读取');
});

const DATA_FN = require('../lib/settings-extra').drawData.toString();

t('SP20 清空数据时最近使用写成功、剪贴板写失败要回滚最近使用', () => {
  /* 锁的是：recents 与 clipHistory 不是原子写入。第二个键失败时只报错，
   * 会让用户在重启后发现最近使用已清空、剪贴板还在。数据分区已搬到
   * lib/settings-extra.js，断言跟着实现走。 */
  /* 锁的是：同上；这里直接读函数源码，避免再引入一次源码文件读取。 */
  assert.ok(/const prevRecents =/.test(DATA_FN)
    && /STORE\.SET, 'recents', prevRecents/.test(DATA_FN),
    '剪贴板写失败后没有回滚最近使用');
});

t('SP21 超级拖拽设置页可重新检测，偏好读取失败时不开放重置', () => {
  /* 锁的是：检测失败提示让用户「点右上角重新检测」，页面却没有按钮。 */
  assert.ok(/const refreshBtn = btn\((?:T\()?'settings\.depsRefresh'\)?/.test(depsStripped),
    '超级拖拽设置页缺少重新检测按钮');
  /* 锁的是：偏好读取失败时仍允许恢复默认，会把读不到的原偏好清空。 */
  assert.ok(/if \(!prefReadOk\)\s*resetBtn\.disabled = true/.test(depsStripped),
    '偏好读取失败时仍允许恢复默认，可能覆盖原设置');
  /* 锁的是：恢复默认是破坏性操作，没有二次确认容易被误点。 */
  assert.ok(/confirmBox\(\{[\s\S]*?settings\.superDropReset/.test(depsStripped),
    '恢复默认没有二次确认');
});

t('SP22 关于分区的全局订阅在设置内部切换时也要退订', () => {
  /* 锁的是：App.onCleanup 只在整页离开时执行，设置页分区切换不触发它。
   * 每次重画「关于」都新订阅 update:state / job:stream，来回切几次就会
   * 累积监听并更新已经脱离文档的旧节点。 */
  assert.ok(/function cleanupAboutSection\s*\(/.test(stripped),
    '缺少关于分区的独立清理函数');
  /* 锁的是：drawBody 清空 body 之前没有退订，旧订阅会继续更新已脱离文档的节点。 */
  assert.ok(/cleanupAboutSection\(\);\s*body\.innerHTML/.test(stripped),
    'drawBody 重画前没有清理上一份关于订阅');
  /* 锁的是：页面级 onCleanup 只登记一次 wrapper，内部必须调用最新一份关于清理。 */
  assert.ok(/aboutCleanupLive = cleanupAbout/.test(stripped)
    && /aboutCleanupRegistered/.test(stripped),
    '页面级清理没有复用最新一份订阅，重画仍会累积 onCleanup 闭包');
});

t('SP23 恢复出厂设置需二次确认，且只走专用 IPC 通道', () => {
  /* 锁的是：把重置做成一个点了就执行的按钮。它清空收藏、笔记、快捷项，
   * 没有确认框等于让误点直接造成不可逆损失。 */
  assert.ok(/data\.factoryConfirm/.test(stripped), '恢复出厂设置缺少二次确认文案');
  /* 锁的是：渲染层自己删文件/清 localStorage —— 它不知道 userData 下
   * 哪些目录是应用数据、哪些是用户文件。必须交给主进程专用通道。 */
  assert.ok(/APP\.FACTORY_RESET,\s*'RESET'/.test(stripped), '没有调用 APP.FACTORY_RESET');
  assert.ok(/factory-reset-row/.test(stripped), '恢复出厂设置没有独立的分隔样式');
  /* 锁的是：点击后不锁按钮，慢磁盘上可能连点两次、生成两份备份。 */
  assert.ok(/resetBtn\.disabled = true/.test(stripped), '执行期间没有禁用按钮');
  /* 锁的是：失败后按钮永远停在「正在重置…」，用户无法重试。 */
  assert.ok(/resetBtn\.disabled = false[\s\S]{0,120}data\.factoryBtn/.test(stripped),
    '失败后没有恢复按钮');
});

console.log('\n结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
