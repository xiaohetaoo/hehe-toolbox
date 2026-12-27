'use strict';
/* 启动快照的纯逻辑构建器。
 *
 * ============ 为什么需要 ============
 * 渲染层第一次 render 之前要拿到这些状态：
 *   keepAlive / prefs / favorites / recents / hotkeys / toolOrder /
 *   hiddenTools / 高危能力（列表与工具映射）
 * 旧实现按分组逐个 `store:get` 串行等待，至少 9 次 IPC 往返。
 * 主进程的 store 已经在内存里，这里把需要的一次性读出来，由一个
 * `boot:snapshot` 返回；渲染层只等一次。
 *
 * ============ 为什么放在 lib ============
 * 主进程只负责注入 storeGet 与高危判据；键名、默认值和结构都在这里，
 * 这样测试可以直接喂假 store 验证，不需要启动 Electron。
 */

function objectOr(value, fallback) {
  return (value && typeof value === 'object' && !Array.isArray(value)) ? value : fallback;
}

function arrayOr(value, fallback) {
  return Array.isArray(value) ? value : fallback;
}

/**
 * @param {{
 *   get?: (key: string, def: any) => any,
 *   capIds?: string[],
 *   capName?: (id: string) => string,
 *   capDesc?: (id: string) => string,
 *   isEnabled?: (id: string) => boolean,
 *   toolCaps?: Record<string, string[]>,
 *   health?: Record<string, any> | null,
 * }} [opts]
 */
function buildSnapshot(opts) {
  const o = opts || {};
  const get = typeof o.get === 'function' ? o.get : (_key, def) => def;
  const capIds = Array.isArray(o.capIds) ? o.capIds.filter((id) => typeof id === 'string') : [];
  const isEnabled = typeof o.isEnabled === 'function' ? o.isEnabled : () => false;
  const capName = typeof o.capName === 'function' ? o.capName : (id) => id;
  const capDesc = typeof o.capDesc === 'function' ? o.capDesc : () => '';

  const caps = capIds.map((id) => ({
    id,
    name: capName(id),
    desc: capDesc(id),
    enabled: !!isEnabled(id),
  }));
  const enabled = caps.filter((c) => c.enabled).map((c) => c.id);

  const toolCaps = {};
  const rawToolCaps = objectOr(o.toolCaps, {});
  for (const [toolId, list] of Object.entries(rawToolCaps)) {
    const capsOfTool = Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
    toolCaps[toolId] = {
      caps: capsOfTool,
      enabled: capsOfTool.some((id) => !!isEnabled(id)),
    };
  }
  const rawLang = get('settings.lang', null);
  const lang = (typeof rawLang === 'string' && rawLang) ? rawLang : null;
  const health = (o.health && typeof o.health === 'object' && !Array.isArray(o.health)) ? o.health : null;

  return {
    ok: true,
    keepAlive: get('settings.keepAlive', 6),
    /* 首屏后的 health / 语言校验直接随快照带回，省掉渲染完成后的两次串行 IPC 往返。 */
    lang,
    health,
    settings: {
      prefs: objectOr(get('settings.prefs', null), {}),
      hotkeys: objectOr(get('settings.hotkeys', null), {}),
    },
    favorites: arrayOr(get('favorites', []), []),
    recents: arrayOr(get('recents', []), []),
    recentsPinned: arrayOr(get('recentsPinned', []), []),
    toolOrder: objectOr(get('toolOrder', null), {}),
    hiddenTools: arrayOr(get('hiddenTools', []), []),
    danger: { caps, enabled, toolCaps },
  };
}

/**
 * 生成 boot:snapshot 的处理器。handle 由主进程负责注册，模块本身不 require
 * electron；测试可以直接调用返回的函数验证通道返回结构。
 * @param {{ get?: (key: string, def: any) => any, capIds?: string[], caps?: Record<string, {name?: string, desc?: string}>, isEnabled?: (id: string) => boolean, toolCaps?: Record<string, string[]>, health?: (() => Record<string, any>) | Record<string, any> | null }} [deps]
 * @returns {() => ReturnType<typeof buildSnapshot>}
 */
function handler(deps) {
  const d = deps || {};
  return () => buildSnapshot({
    get: d.get,
    capIds: d.capIds,
    capName: (id) => (d.caps && d.caps[id] && d.caps[id].name) || id,
    capDesc: (id) => (d.caps && d.caps[id] && d.caps[id].desc) || '',
    isEnabled: d.isEnabled,
    toolCaps: d.toolCaps,
    health: d.health && typeof d.health === 'function' ? d.health() : d.health,
  });
}

module.exports = { buildSnapshot, handler };
