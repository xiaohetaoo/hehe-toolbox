'use strict';
/* 托盘菜单里的快捷动作。
 *
 * 这里只放**纯数据与收敛规则**：主进程据此拼菜单，设置页据此画勾选，
 * 两边共用同一份清单，避免出现「设置里能勾、菜单里没有」的分叉。
 * 菜单顶部的「显示主界面」和底部的「退出」是固定项，不在这张表里，
 * 也不允许用户隐藏 —— 否则托盘会失去最基本的出口。
 */
(function (root, /** @type {any} */ api) {
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /** @type {any} */
  const g = root;
  if (g) g.TrayActions = api;

  /* kind 决定主进程怎么执行：
   *   snip  —— 启动截图标注
   *   pin   —— 贴出剪贴板里的图片
   *   ocr   —— 把剪贴板图片送进 OCR
   *   tool  —— 打开主界面并跳到 toolId 对应的工具页
   * defaultOn 只影响第一次运行；用户保存过之后以 store 为准。 */
  const ITEMS = [
    { id: 'snip', kind: 'snip', zh: '截图标注', en: 'Annotate screenshot', defaultOn: true },
    { id: 'pin', kind: 'pin', zh: '贴剪贴板图片', en: 'Pin clipboard image', defaultOn: true },
    { id: 'ocr', kind: 'ocr', zh: 'OCR 剪贴板图片', en: 'OCR clipboard image', defaultOn: true },
    { id: 'notes', kind: 'tool', toolId: 'local-notes', zh: '记事', en: 'Notes', defaultOn: true },
    { id: 'clipboard', kind: 'tool', toolId: 'clipboard-history', zh: '剪贴板历史', en: 'Clipboard history', defaultOn: false },
    { id: 'color', kind: 'tool', toolId: 'color-picker', zh: '屏幕取色', en: 'Screen color picker', defaultOn: false },
    { id: 'record', kind: 'tool', toolId: 'screen-rec', zh: '屏幕录制', en: 'Screen recording', defaultOn: false },
    { id: 'calculator', kind: 'tool', toolId: 'calculator', zh: '计算器', en: 'Calculator', defaultOn: false },
    { id: 'quicklaunch', kind: 'tool', toolId: 'quick-launch', zh: '快捷启动', en: 'Quick launch', defaultOn: false },
  ];
  const BY_ID = new Map(ITEMS.map((item) => [item.id, item]));
  const DEFAULT_IDS = ITEMS.filter((item) => item.defaultOn).map((item) => item.id);

  function copy(item) {
    return {
      id: item.id,
      kind: item.kind,
      toolId: item.toolId,
      zh: item.zh,
      en: item.en,
      defaultOn: !!item.defaultOn,
    };
  }

  /** 完整清单（深拷贝，调用方可以排序/过滤，不会污染模块）。 */
  api.all = function all() { return ITEMS.map(copy); };

  /** 第一次运行或偏好为空时的默认可见项。 */
  api.defaults = function defaults() { return DEFAULT_IDS.slice(); };

  api.isValid = function isValid(id) {
    return typeof id === 'string' && BY_ID.has(id);
  };

  /** 把 store 里的数组收敛成合法、去重、保持用户顺序的 id 列表。
   *
   * 传 null/undefined（从未保存过）返回默认值；传空数组表示用户主动
   * 把快捷项全关了，必须保留为空，不能又"好心"恢复默认。 */
  api.normalize = function normalize(value) {
    if (!Array.isArray(value)) return api.defaults();
    const out = [];
    const seen = new Set();
    for (const id of value) {
      if (!api.isValid(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  };

  /** 语言文案。主进程没有渲染层的 i18n，只能按 uiLang 直接取。 */
  api.label = function label(item, lang) {
    if (!item) return '';
    return lang === 'en' ? item.en : item.zh;
  };

  api.get = function get(id) {
    const item = BY_ID.get(id);
    return item ? copy(item) : null;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this, {});
