/* 页面内快捷键：工具页可以注册「本页生效」的快捷键。
 *
 * ============ 解决什么 ============
 * 原来只有两个全局快捷键（命令面板、剪贴板动作），写死在设置页里。
 * 但真正高频的是**页面内动作**：媒体页的「开始」「取消」、
 * 图片页的「全选」「清空」、文本页的「保存」。
 * 这些键被按到的次数远多于 Ctrl+K，却一个都不能自定义。
 *
 * ============ 为什么按"页面"而不是"全局动作"设计 ============
 * 全局动作表要求键位唯一（撞键就静默失效），而页面内快捷键的冲突面
 * 小得多 —— 只要同一页内不重就好。所以：
 *   · 全局表（settings.hotkeys）：命令面板、剪贴板动作，跨页唯一
 *   · 页面表（本模块）：每页各自一套，只在本页 act 时生效
 * 两者共存，全局优先（全局键在页面内也管用）。
 *
 * ============ 冲突怎么处理 ============
 * 只拒绝「同一页内撞键」。不拒绝与全局表撞键 —— 那会导致「这页永远
 * 抢不到 Ctrl+K」这类困惑，而用户改的是两个不同的东西。
 * 实测更符合直觉的做法是：全局先判，页面后判（页面之内的键优先响应
 * 本页动作，但只要不是全局键就互不干扰）。
 */
(function (root) {
  /** 当前页面的快捷键表：Map<动作 id, { combo, label, run }> */
  let current = null;
  /** 当前页面的名字（只用于诊断与去重判断） */
  let currentName = '';

  const MAX_COMBO_LEN = 40;
  /* 【集合里是 normalizeString 的形态（'Ctrl+A'，不带 Key 前缀）】 */
  const NATIVE_EDIT = new Set([
    'Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y',
    'Meta+A', 'Meta+C', 'Meta+V', 'Meta+X', 'Meta+Z',
  ]);

  function canonCombo(HK, c) {
    const n = HK && typeof HK.normalizeString === 'function' ? HK.normalizeString(c) : '';
    return n || c.toLowerCase();
  }

  function makeEntry(item, HK, seen, conflicts) {
    if (!item || typeof item !== 'object') return null;
    const combo = typeof item.combo === 'string' ? item.combo.trim() : '';
    if (!combo || combo.length > MAX_COMBO_LEN) return null;
    if (!item.id || typeof item.run !== 'function') return null;
    const key = canonCombo(HK, combo);
    if (seen.has(key)) {
      conflicts.push(item.id + ' 与 ' + seen.get(key) + ' 都用了 ' + combo);
      return null;
    }
    seen.set(key, item.id);
    return { id: item.id, combo, norm: '', label: String(item.label || item.id), run: item.run };
  }

  function validateMap(HK, map, conflicts) {
    if (!(HK && typeof HK.validate === 'function' && map.size)) return;
    const raw = {};
    for (const it of map.values()) raw[it.id] = it.combo;
    let result = null;
    try { result = HK.validate(raw); } catch (e) { result = null; }
    const badActions = new Set((result && result.errors ? result.errors : []).map((x) => x.action));
    for (const id of badActions) {
      const it = map.get(id);
      if (it) conflicts.push(id + ' 的组合不合法：' + it.combo);
      map.delete(id);
    }
  }

  function finalizeNorm(HK, map) {
    for (const it of map.values()) {
      it.norm = HK && typeof HK.normalizeString === 'function'
        ? HK.normalizeString(it.combo)
        : it.combo.toLowerCase();
    }
  }

  /**
   * 为某页注册一套快捷键。
   * 【参数名不能叫 pageName / list】模块底部有同名的 pageName() / list()，
   * 函数声明会提升，形参再叫一样的名字就是 no-shadow（lint 会红），
   * 而且读代码时分不清是形参还是那两个查询函数。
   * @param {string} page
   * @param {Array<{id:string, combo:string, label:string, run:Function}>} items
   * @returns {{dispose:Function, conflicts:string[]}}
   */
  function register(page, items) {
    const HK = root.Hotkey;
    const map = new Map();
    const conflicts = [];
    const seen = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      const entry = makeEntry(item, HK, seen, conflicts);
      if (entry) map.set(entry.id, entry);
    }
    /* 一次性校验整张表：把不合法的条目剔掉（保留合法的那些，
     * 用户不必因为一个写错的组合就丢掉整页快捷键）。 */
    validateMap(HK, map, conflicts);
    /* 校验后再算一次规范化串（matches 用得到；这里只是留档） */
    finalizeNorm(HK, map);

    current = map;
    currentName = String(page || '');
    return {
      dispose() {
        /* 只有当前页是自己的时候才清空 —— 否则旧页的 dispose 会把
         * 新页刚注册的表清掉（页面切换时序里很容易发生）。 */
        if (current === map) { current = null; currentName = ''; }
      },
      conflicts,
    };
  }

  function isEditableTarget(target) {
    return !!(target && (
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
      (target.isContentEditable === true)
    ));
  }
  function hasCommandModifier(e) {
    return !!(e.ctrlKey || e.altKey || e.metaKey);
  }

  /**
   * 尝试处理一次按键。
   * @param {KeyboardEvent} e
   * @returns {boolean} 是否被某个页面动作吃掉了
   */
  function handleKey(e) {
    if (!current || !current.size) return false;
    /* 【输入框里不抢键】用户在文本框里打字时，无修饰键不劫持；
     * 带 Ctrl/Alt/Meta 的编辑键（Ctrl+A/C/V/X/Z/Y）也保留原生语义。 */
    const inField = isEditableTarget(e.target);
    if (inField && !hasCommandModifier(e)) return false;

    const HK = root.Hotkey;
    for (const item of current.values()) {
      if (inField && NATIVE_EDIT.has(item.norm)) continue;
      const hit = HK && typeof HK.matches === 'function'
        ? HK.matches(e, item.combo)
        : false;
      if (!hit) continue;
      e.preventDefault();
      e.stopPropagation();
      try { item.run(e); } catch (err) { /* 单个动作失败不影响其它键 */ }
      return true;
    }
    return false;
  }

  /** 当前页注册了哪些快捷键（设置页/帮助展示用） */
  function list() {
    if (!current) return [];
    return Array.from(current.values()).map((x) => ({ id: x.id, combo: x.combo, label: x.label }));
  }

  /** 当前页名字 */
  function pageName() { return currentName; }

  /** 清空（切页兜底；正常情况下用 register 返回的 dispose） */
  function clear() { current = null; currentName = ''; }

  /** @type {any} */
  const g = root;
  g.PageHotkeys = { register, handleKey, list, pageName, clear, MAX_COMBO_LEN };
})(typeof globalThis !== 'undefined' ? globalThis : this);
