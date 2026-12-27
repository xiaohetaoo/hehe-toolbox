'use strict';
/* 设置页的**纯数据规格**：分区列表与偏好分组。
 *
 * ============ 为什么单独抽出来 ============
 * js/app.js 是一个 3500 行的 IIFE，设置页占 1083 行（30%）。
 * 试过整块搬走，但评估结果是**不可行**：
 *   · 需要注入 43 个外部依赖
 *   · 其中 7 个是可变的闭包状态（state / lang / settingsSection /
 *     currentAccent / keepAlive / drawToken / shellCleanup）
 *   · 这些状态必须与 app.js 保持同一份，包成 {get,set} 要改写几百处调用点，
 *     直接传引用又会产生隐式双向依赖 —— 拆完反而更难改
 *
 * 所以退一步：把**真正无闭包依赖的纯数据**抽出来。
 * 这两张表的共同点：
 *   · 只描述「有哪些分区 / 每个分区有哪些键」
 *   · 不含任何行为，不读 state，不碰 DOM
 *   · 改它们不需要理解 app.js 的任何机制
 * 这已经是能安全抽出的最大部分 —— 剩下的都是强耦合的绘制逻辑。
 *
 * ============ 为什么用 UMD ============
 * 与 lib/sort-tools.js / lib/pinyin.js 一致：node 侧可 require 做测试，
 * 浏览器侧挂 window.SettingsSpec。直接写 module.exports 会在浏览器里
 * 抛 "module is not defined"（踩过）。
 */

(function (root, /** @type {any} */ api) {
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /** @type {any} */
  const g = root;
  if (g) g.SettingsSpec = api;

  /* ---- 设置页的左侧导航分区 ---- */
  /* icon 是项目内置图标名（不许用 emoji，见 assets/icons）。
   * id 同时是 settingsSection 的取值，改它要同步改 renderSettings 的分支。 */
  const SECTIONS = [
    { id: 'general', nameKey: 'settings.general', icon: 'settings' },
    /* 托盘快捷项：只控制菜单里显示哪些动作；显示主界面/退出固定保留。 */
    { id: 'tray', nameKey: 'settings.trayMenu', icon: 'list' },
    /* 超级拖拽：展示可识别的文件格式与可选软件，面向不知道文件怎么打开的用户。
     * 图标用 upload（拖入的方向），与首页的拖拽提示保持同一视觉语义。 */
    { id: 'superdrop', nameKey: 'settings.superDrop', icon: 'upload' },
    /* 依赖安装：外部引擎与可选软件集中检测/安装。图标用 download（向下箭头），
     * 与「下载安装」这个动作直接对应。 */
    { id: 'deps', nameKey: 'settings.deps', icon: 'download' },
    /* 图标用 grid（四宫格），与「通用」的 settings（三横线 + 圆点）
     * 在 16px 下也能一眼区分；原先用 sliders，远看仍像三条线，用户反馈重复。 */
    { id: 'defaults', nameKey: 'settings.defaults', icon: 'grid' },
    { id: 'appearance', nameKey: 'settings.appearance', icon: 'sun' },
    { id: 'danger', nameKey: 'settings.danger', icon: 'alert' },
    { id: 'data', nameKey: 'settings.data', icon: 'shield' },
    /* 「隐藏的卡片」：右键菜单里隐藏掉的工具在这里找回。
     * 图标用 eye-off（闭眼），与卡片右键菜单里的「隐藏卡片」同一个图标，
     * 用户在两处看到的是同一个视觉线索。 */
    { id: 'hidden', nameKey: 'settings.hidden', icon: 'eye-off' },
    { id: 'about', nameKey: 'settings.about', icon: 'info' },
  ];

  /* ---- 「工具默认值」页里的偏好分组 ---- */
  /* 这些键必须都在 lib/prefs-spec.js 的 SPECS 里；渲染时会跳过不存在的键
   * （规格表改名时不至于整页炸），所以顺序与归属是这里唯一的职责。
   * 分组只影响**显示顺序与标题**，不产生第二份数据源。 */
  const PREF_GROUPS = [
    {
      title: 'settings.prefGroup.clip',
      keys: ['clipHistoryLimit', 'clipTextLimitKB'],
    },
    {
      title: 'settings.prefGroup.home',
      keys: ['recentLimit'],
    },
    {
      title: 'settings.prefGroup.toolDefaults',
      keys: ['imgCompressQuality', 'recFps'],
    },
    {
      title: 'settings.prefGroup.update',
      /* autoUpdate 只在 NSIS 安装版上生效（便携版没有安装目录可替换）。
       * 便携版用户勾了却不起作用是最差体验，所以文案里写明了适用范围。 */
      keys: ['updateTtlHours', 'updateCheckOnStart', 'autoUpdate'],
    },
    {
      title: 'settings.prefGroup.notify',
      keys: ['jobDoneNotify'],
    },
    {
      title: 'settings.prefGroup.advanced',
      keys: ['dragMaxDepth', 'dragMaxFiles', 'rulerMinLen', 'crashLogKeep'],
    },
  ];

  /* ---- offer 给调用方的方法 ---- */
  /**
   * 把 SECTIONS 里的 nameKey 解析成当前语言的名字。
   * @param {(key:string)=>string} T 翻译函数
   * @returns {Array<{id:string,name:string,icon:string}>}
   */
  api.sections = function sections(T) {
    return SECTIONS.map((s) => ({ id: s.id, name: T(s.nameKey), icon: s.icon }));
  };

  /**
   * 取偏好分组（原样，含 title 的 i18n key）。
   * @returns {Array<{title:string,keys:string[]}>}
   */
  api.prefGroups = function prefGroups() {
    /* 返回深拷贝：调用方可能就地排序/过滤，不该污染这份规格 */
    return PREF_GROUPS.map((g2) => ({ title: g2.title, keys: g2.keys.slice() }));
  };

  /** 原始表（只读，测试用） */
  api._SECTIONS = SECTIONS;
  api._PREF_GROUPS = PREF_GROUPS;
})(typeof globalThis !== 'undefined' ? globalThis : this, {});
