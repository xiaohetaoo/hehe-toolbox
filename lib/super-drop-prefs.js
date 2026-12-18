'use strict';
/* 超级拖拽的「每种格式默认用哪个软件打开」偏好。
 *
 * ============ 为什么单独一个模块 ============
 * 这个偏好有四个读写点：
 *   ① 设置页画下拉框、写选择；
 *   ② 拖拽卡片读选择、切换软件；
 *   ③ 主进程 SUPER.OPEN 校验「自定义程序」确实来自用户保存的偏好；
 *   ④ Node 测试验证脏数据不会把任意程序路径写进 IPC。
 * 如果每处各写一份 normalize，很容易出现「设置页能保存、卡片读不出来」
 * 或「手改 store 后把任意 exe 路径当打开方式」。
 *
 * 存储键是 settings.superDropApps，值有三种形态：
 *   { "code": "notepad", "video": "potplayer" }              // 推荐/备选目录里的 appId
 *   { "image": { type: "custom", path: "D:\\Apps\\Honeyview.exe", name: "Honeyview" } }
 *   { "text": "__system__" }                                  // 系统默认关联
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
  const SYSTEM = '__system__';
  /** 仅用于下拉框的三个特殊情况；真正写进 store 的是 SYSTEM 或自定义对象。 */
  const CUSTOM = '__custom__';
  const APP_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
  const PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/;
  const EXE_RE = /\.(?:exe|com)$/i;

  function isSystem(value) {
    return value === SYSTEM;
  }

  /** 自定义程序对象：路径必须是绝对 Windows 路径，且是可执行文件。 */
  function isCustom(value) {
    return !!value
      && typeof value === 'object'
      && !Array.isArray(value)
      && value.type === 'custom'
      && typeof value.path === 'string'
      && value.path.length <= 1024
      && PATH_RE.test(value.path)
      && EXE_RE.test(value.path)
      && typeof value.name === 'string'
      && value.name.trim().length > 0
      && value.name.length <= 80;
  }

  function custom(pathValue, name) {
    const p = String(pathValue || '');
    const base = p.split(/[\\/]/).pop() || '程序';
    const n = String(name || base.replace(/\.(?:exe|com)$/i, '')).trim().slice(0, 80) || '程序';
    return { type: 'custom', path: p, name: n };
  }

  /** 把 store 里读到的值收敛成普通对象。
   * 脏数据（数组、数字、超长字符串、原型污染键、非绝对路径）一律丢掉，
   * 调用方拿到的永远是可安全遍历的普通对象。 */
  function normalize(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const kindId of Object.keys(raw)) {
      if (!APP_ID_RE.test(kindId)) continue;
      const value = raw[kindId];
      if (typeof value === 'string') {
        if (value === SYSTEM || APP_ID_RE.test(value)) out[kindId] = value;
        continue;
      }
      if (isCustom(value)) out[kindId] = custom(value.path, value.name);
    }
    return out;
  }

  /** 取某个格式的显式选择；没有选择或值非法时返回 null。 */
  function get(map, kindId) {
    const m = normalize(map);
    return Object.prototype.hasOwnProperty.call(m, kindId) ? m[kindId] : null;
  }

  /** 返回修改后的新对象，不原地改调用方的 map。
   * 值为空、非法或等于推荐软件时删除覆盖，回到「跟随目录默认值」。 */
  function set(map, kindId, value, recommendedId) {
    const out = normalize(map);
    if (!APP_ID_RE.test(String(kindId || ''))) return out;
    if (!value || (typeof value === 'string' && value === recommendedId)) {
      delete out[kindId];
      return out;
    }
    if (typeof value === 'string') {
      if (value === SYSTEM || APP_ID_RE.test(value)) out[kindId] = value;
      return out;
    }
    if (isCustom(value)) out[kindId] = custom(value.path, value.name);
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

  /** 显式选择是否属于这个类型（防止旧配置在目录换软件后越权）。
   * 自定义程序不算 appId；这里只负责目录内的 id。 */
  function isAllowed(kind, value) {
    return !!value && typeof value === 'string' && appIds(kind).indexOf(value) !== -1;
  }

  /** 这个格式是否允许用户改打开方式。压缩包主按钮固定是解压；脚本/程序
   * 必须走安全固定路径，所以这三类不提供下拉框。 */
  function canChoose(kind) {
    return !!kind && kind.risk !== 'script' && kind.risk !== 'executable'
      && kind.id !== 'archive' && kind.id !== 'folder';
  }

  /** 值是否是可保存的合法偏好，且没有越过该类型的安全边界。 */
  function isValidFor(kind, value) {
    if (!canChoose(kind)) return false;
    if (typeof value === 'string') {
      /* .js/.py 等代码的 Windows 关联通常是解释器，系统默认不能作为
       * 安全打开方式保存；编辑器 appId 或自定义程序仍然可以。 */
      if (value === SYSTEM) return !kind.unsafeDefault;
      return isAllowed(kind, value);
    }
    return isCustom(value);
  }

  /* store:set 入口用：superDropApps 只接受白名单结构，子路径写入拒绝，
   * 整表写入先经同一份 normalize 清洗（丢弃非法扩展名键、非绝对路径等）。 */
  function normalizeStoreWrite(key, value) {
    const parts = String(key).split('.');
    if (parts[0] !== 'settings' || parts[1] !== 'superDropApps') return value;
    /* 只接受整表写入：子路径（settings.superDropApps.video）能绕过 validate，
     * 把任意字符串塞成某个格式的打开方式。错误带 code，调用方不必匹配文案。 */
    if (parts.length !== 2) {
      const err = /** @type {any} */ (new Error('该存储路径由主进程管理，不能从页面修改'));
      err.code = 'STORE_KEY_SUB';
      throw err;
    }
    return normalize(value);
  }

  return {
    KEY, SYSTEM, CUSTOM,
    normalize, get, set, appIds, isAllowed, isSystem, isCustom, custom, canChoose, isValidFor,
    normalizeStoreWrite,
  };
});
