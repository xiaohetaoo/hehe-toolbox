'use strict';
/* 启动状态落地：把首帧快照的原始值清洗成渲染层内存形状。
 *
 * ============ 为什么单独一个文件 ============
 * js/app.js 已经是巨型文件，启动快照的清洗规则（数组/对象/坏 store 兜底）
 * 是一组可以独立测试的纯逻辑。放在这里以后，app.js 只保留三行赋值，
 * 清洗规则也能被 Node 直接 require 验证，不需要启动 Electron。
 *
 * 依赖通过参数注入：Prefs / CardMenu / 保活上限回调都由调用方传，
 * 这里不直接碰应用的闭包状态。
 */
(function () {
  function objectOr(value, fallback) {
    return (value && typeof value === 'object' && !Array.isArray(value)) ? value : fallback;
  }

  function stringList(value) {
    return (Array.isArray(value) ? value : []).filter((x) => typeof x === 'string');
  }

  /** 收藏/最近/快捷键/卡片顺序：两路（快照与旧串行读取）共用同一套清洗。 */
  function userData(fav, rec, hotkeys, toolOrder) {
    return {
      favorites: stringList(fav),
      recents: stringList(rec),
      hotkeys: objectOr(hotkeys, {}),
      toolOrder: objectOr(toolOrder, {}),
    };
  }

  /** 高危能力：enabled 是 id 数组，info 是 id→{name,desc}，toolCaps 是工具映射。 */
  function danger(payload) {
    if (!payload || typeof payload !== 'object') {
      return { enabled: [], info: {}, toolCaps: {} };
    }
    const info = {};
    for (const c of (Array.isArray(payload.caps) ? payload.caps : [])) {
      if (c && typeof c.id === 'string') info[c.id] = c;
    }
    return {
      enabled: Array.isArray(payload.enabled) ? payload.enabled : [],
      info,
      toolCaps: objectOr(payload.toolCaps, {}),
    };
  }

  /**
   * 把快照落到应用状态。hooks:
   *   keepAlive(v)       —— 应用保活上限（含夹取）
   *   user(normalized)   —— 写入 favorites/recents/hotkeys/toolOrder
   *   danger(normalized) —— 写入高危能力三个变量
   * 返回 false 表示快照无效，调用方应回退旧的串行读取。
   *
   * 【必须要求 ok === true 和完整对象】旧实现只拒 `ok === false`：
   * 主进程/预加载脚本版本不匹配、IPC 返回 `{}` 或只回了一半字段时，
   * 会被当成成功快照 —— 收藏/最近被空数组覆盖、高危能力被清空并跳过
   * 串行回退。后者尤其危险：界面会把需要高危能力的工具显示成可用，
   * 而写盘状态又没读出来。快照是**可选加速**，形状不对就应完整回退。
   */
  function validSnapshot(snap) {
    if (!snap || snap.ok !== true) return null;
    const settings = objectOr(snap.settings, null);
    if (!settings || !objectOr(settings.prefs, null) || !objectOr(settings.hotkeys, null)) return null;
    if (!Array.isArray(snap.favorites) || !Array.isArray(snap.recents)) return null;
    if (!Array.isArray(snap.hiddenTools)) return null;
    if (!objectOr(snap.toolOrder, null)) return null;
    if (!objectOr(snap.danger, null) || !Array.isArray(snap.danger.caps)
      || !Array.isArray(snap.danger.enabled) || !objectOr(snap.danger.toolCaps, null)) return null;
    return settings;
  }

  function applySnapshotHooks(snap, settings, hooks) {
    const h = hooks || {};
    if (typeof h.keepAlive === 'function') h.keepAlive(snap.keepAlive);
    if (window.Prefs && typeof window.Prefs.applyFromStore === 'function') {
      window.Prefs.applyFromStore(settings.prefs);
    }
    if (typeof h.user === 'function') {
      h.user(userData(snap.favorites, snap.recents, settings.hotkeys, snap.toolOrder));
    }
    if (typeof h.recentsPinned === 'function') h.recentsPinned(stringList(snap.recentsPinned));
    if (typeof h.danger === 'function') h.danger(danger(snap.danger));
    if (window.CardMenu && typeof window.CardMenu.setHiddenList === 'function') {
      window.CardMenu.setHiddenList(snap.hiddenTools);
    }
  }

  function snapshot(snap, hooks) {
    const settings = validSnapshot(snap);
    if (!settings) return false;
    applySnapshotHooks(snap, settings, hooks);
    return true;
  }

  window.BootApply = { userData, danger, snapshot };
})();
