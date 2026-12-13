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

    /* 先校验再写入：边写边验会让"后写的覆盖先写的"，用户不知道谁赢了 */
    /* 【判重必须用规范化串，不能只 toLowerCase】
     * 同一组键有无数种写法：`Ctrl+Shift+K` / `Shift+Ctrl+K` / `ctrl + shift + k`。
     * 原来只比小写原文，前两种写法不算重复 —— 但 lib/hotkey 的 matches
     * 会把它们认成同一个按键事件，于是排在后面的那条**永远按不到**：
     * 用户配了键、界面上也显示着，按下去却是另一条动作。
     * 这正是注释里说要避免的"静默失效"，只是漏了写法顺序这一维。 */
    const canon = (c) => {
      const n = HK && typeof HK.normalizeString === 'function' ? HK.normalizeString(c) : '';
      return n || c.toLowerCase();
    };
    const seen = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || typeof item !== 'object') continue;
      const combo = typeof item.combo === 'string' ? item.combo.trim() : '';
      if (!combo || combo.length > MAX_COMBO_LEN) continue;
      if (!item.id || typeof item.run !== 'function') continue;
      /* 用 lib/hotkey 的校验：拒绝无修饰键单键、系统保留键。
       * 【validate 接收的是"整张表"而不是单个组合】所以这里先攒起来，
       * 最后一次性校验；否则每个组合单独调会漏掉跨条目的重复检测。 */
      const key = canon(combo);
      if (seen.has(key)) {
        conflicts.push(item.id + ' 与 ' + seen.get(key) + ' 都用了 ' + combo);
        continue;
      }
      seen.set(key, item.id);
      map.set(item.id, {
        id: item.id,
        combo,
        norm: '',
        label: String(item.label || item.id),
        run: item.run,
      });
    }

    /* 一次性校验整张表：把不合法的条目剔掉（保留合法的那些，
     * 用户不必因为一个写错的组合就丢掉整页快捷键）。 */
    if (HK && typeof HK.validate === 'function' && map.size) {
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
    /* 校验后再算一次规范化串（matches 用得到；这里只是留档） */
    for (const it of map.values()) {
      it.norm = HK && typeof HK.normalizeString === 'function'
        ? HK.normalizeString(it.combo)
        : it.combo.toLowerCase();
    }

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

  /**
   * 尝试处理一次按键。
   * @param {KeyboardEvent} e
   * @returns {boolean} 是否被某个页面动作吃掉了
   */
  function handleKey(e) {
    if (!current || !current.size) return false;
    /* 【输入框里不抢键】用户在文本框里打字时，Ctrl+A（全选文字）、
     * Ctrl+S（浏览器默认保存）之类不该被页面动作劫持。
     * 只放行带 Ctrl/Alt/Meta 的组合 —— 那是明确的命令意图，
     * 而不是输入行为。Shift 单独不算（Shift+方向键是选词）。 */
    const t = /** @type {HTMLElement|null} */ (e.target);
    const inField = t && (
      t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' ||
      (t.isContentEditable === true)
    );
    const hasCmdMod = e.ctrlKey || e.altKey || e.metaKey;
    if (inField && !hasCmdMod) return false;

    /* 【输入框里的原生编辑键要放行，即使带了 Ctrl】
     * 上面的规则是「带 Ctrl/Alt/Meta 就算命令意图」，但对 Ctrl+A / C / V / X
     * 恰好相反：在输入框里 Ctrl+A 是「全选这段文字」，不是「全选文件列表」。
     * 过去媒体页若把 Ctrl+A 绑成全选，用户在文件名框里按 Ctrl+A 会看不到
     * 任何文字被选中，只觉得「输入框坏了」。这几个键在文本框内有确定的
     * 原生语义，页面动作不该抢。 */
    /* 【只放行编辑类，不放行命令类】
     * A/C/V/X/Z/Y 在文本框里有确定的原生语义（全选/复制/粘贴/剪切/撤销/重做），
     * 抢掉它们用户会觉得"输入框坏了"。
     * Ctrl+S / Ctrl+F / Ctrl+P 不同：它们不是编辑行为，而是明确的命令意图 ——
     * 应用里常见的绑定就是"保存当前结果""搜索"。把它们也放行，等于让
     * 页面注册的保存键在输入框里静默失灵（既有测试 P6 锁的就是这条）。
     * 【集合里是 normalizeString 的形态（'Ctrl+A'，不带 Key 前缀）】 */
    const NATIVE_EDIT = new Set([
      'Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y',
      'Meta+A', 'Meta+C', 'Meta+V', 'Meta+X', 'Meta+Z',
    ]);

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
