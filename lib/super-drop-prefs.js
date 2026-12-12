'use strict';
/* 超级拖拽的「每种格式默认用哪个软件打开」偏好。
 *
 * ============ 为什么单独一个模块 ============
 * 这个偏好有三个读写点：
 *   ① 设置页画下拉框、写选择；
 *   ② 拖拽卡片读选择、切换软件；
 *   ③ Node 测试验证脏数据不会把 appId 写进 IPC。
 * 如果三处各写一份 normalize，很容易出现「设置页能保存、卡片读不出来」
 * 或「手改 store 后把任意字符串当 appId 传下去」。
 *
 * 存储键是 settings.superDropApps，形状为：
 *   { "code": "notepad", "video": "potplayer" }
 * 没有登记的格式表示沿用文件类型目录里的推荐软件；选推荐软件时会删掉
 * 这一项，而不是存一个和推荐值相同的副本 —— 这样以后升级推荐软件，用户
 * 没有主动改过的格式会跟着升级。
 *
 * UMD 形态与 lib/file-kind.js 一致：浏览器挂 window.SuperDropPrefs，
 * Node 走 module.exports。这样测试可以直接 require，不用启动 Electron。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SuperDropPrefs = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  'use strict';

  const KEY = 'settings.superDropApps';
  const APP_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

  /** 把 store 里读到的值收敛成 { kindId: appId }。
   * 脏数据（数组、数字、超长字符串、原型污染键）一律丢掉，调用方
   * 拿到的永远是可安全遍历的普通对象。 */
  function normalize(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const kindId of Object.keys(raw)) {
      if (!APP_ID_RE.test(kindId)) continue;
      const appId = raw[kindId];
      if (typeof appId !== 'string' || !APP_ID_RE.test(appId)) continue;
      out[kindId] = appId;
    }
    return out;
  }

  /** 取某个格式的显式选择；没有选择或值非法时返回 null。 */
  function get(map, kindId) {
    const m = normalize(map);
    return Object.prototype.hasOwnProperty.call(m, kindId) ? m[kindId] : null;
  }

  /** 返回修改后的新对象，不原地改调用方的 map。
   * appId 为空、非法或等于推荐软件时删除覆盖，回到「跟随目录默认值」。 */
  function set(map, kindId, appId, recommendedId) {
    const out = normalize(map);
    if (!APP_ID_RE.test(String(kindId || ''))) return out;
    if (!appId || appId === recommendedId || !APP_ID_RE.test(String(appId))) {
      delete out[kindId];
      return out;
    }
    out[kindId] = appId;
    return out;
  }

  /** 某个类型可选的全部 appId：推荐在前，备选去重。 */
  function appIds(kind) {
    const out = [];
    if (kind && kind.appId) out.push(kind.appId);
    for (const id of ((kind && kind.altApps) || [])) {
      if (id && out.indexOf(id) === -1) out.push(id);
    }
    return out;
  }

  /** 显式选择是否属于这个类型（防止旧配置在目录换软件后越权）。 */
  function isAllowed(kind, appId) {
    return !!appId && appIds(kind).indexOf(appId) !== -1;
  }

  return { KEY, normalize, get, set, appIds, isAllowed };
});
