'use strict';
const SuperDropPrefs = require('./super-drop-prefs');
const TrayActions = require('./tray-actions');
/* store 数据文件的**结构规整**（纯函数，可单测）。
 *
 * ============ 为什么需要 ============
 * main.js 的 loadStore 只处理「JSON 语法错」：解析失败时留损坏副本、回退默认值。
 * 但语法正确、**结构错**的文件它一律照单全收，例如：
 *   · 手工编辑把 `"favorites": [...]` 改成了对象
 *   · 旧版本迁移留下的 `"notes": null`
 *   · `settings` 被写成数组或字符串
 * 之后任何 `storeData.favorites.push(...)` 都会抛 TypeError，首页收藏区、
 * 标签栏、笔记页直接崩 —— 用户唯一的出路是找到并删掉 hehe-data.json，
 * 而他根本不知道这个文件在哪。
 *
 * ============ 规整原则 ============
 *   ① 以 defaults（main.js 的 storeData 初值）的**顶层类型**为准；
 *   ② 类型不符 → 回落到该键的默认值（[] 或 {}），并报告改了哪些键；
 *   ③ 不猜内部内容（数组里的元素、对象里的字段一律不动）；
 *   ④ 未知的顶层键原样保留 —— 旧版本写进去的字段不该在下次保存时消失。
 *
 * 返回 { data, fixed }：data 可直接作为新的 storeData；fixed 是「被规整的键
 * 路径」列表，调用方据此打日志/提示，而不是静默吞掉。
 */
function sanitizeStoreShape(parsed, defaults) {
  const fixed = [];
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { data: null, fixed: ['<root>'] };
  }
  const out = Object.assign({}, parsed);
  const defs = defaults && typeof defaults === 'object' ? defaults : {};
  for (const k of Object.keys(defs)) {
    const isArr = Array.isArray(defs[k]);
    const has = Object.prototype.hasOwnProperty.call(out, k);
    if (!has) {
      // 默认结构里有、文件里没有：补上（首次运行/旧版本新增键都走这里，不算异常）
      const defVal = defs[k];
      out[k] = Array.isArray(defVal) ? [] : (defVal && typeof defVal === 'object' ? {} : defVal);
      continue;
    }
    const v = out[k];
    if (isArr) {
      if (!Array.isArray(v)) { fixed.push(k); out[k] = []; }
    } else if (defs[k] === null || typeof defs[k] !== 'object') {
      /* 标量默认值（例如 schemaVersion: 1）：类型不符时回落到默认值。
       * 之前这里只处理数组/对象，标量会被误判成“不是对象”而改成 {}。 */
      if (typeof v !== typeof defs[k]) { fixed.push(k); out[k] = defs[k]; }
    } else if (v === null || typeof v !== 'object' || Array.isArray(v)) {
      fixed.push(k);
      out[k] = {};
    }
  }
  /* settings.prefs 必须是普通对象：它被 Prefs 当作「键值袋」读写。
   * 若是数组/字符串，读端会静默回落默认值（看起来"设置没保存"），
   * 而设置页保存时会整体覆盖 —— 用户其它偏好一起丢。 */
  const s = out.settings;
  if (s && typeof s === 'object' && !Array.isArray(s) && Object.prototype.hasOwnProperty.call(s, 'prefs')) {
    const p = s.prefs;
    if (p === null || typeof p !== 'object' || Array.isArray(p)) {
      fixed.push('settings.prefs');
      s.prefs = {};
    }
  }
  /* settings.superDropApps 是「格式 → appId / __system__ / 自定义程序对象」
   * 的映射。内部脏值是拖拽卡片和设置页共同读取的入口，结构不对时按
   * SuperDropPrefs 的规则收敛；自定义路径必须绝对且是 exe/com，避免手工
   * 编辑把任意命令写进打开链路。 */
  if (s && typeof s === 'object' && !Array.isArray(s)
    && Object.prototype.hasOwnProperty.call(s, 'superDropApps')) {
    const raw = s.superDropApps;
    const clean = SuperDropPrefs.normalize(raw);
    if (JSON.stringify(raw) !== JSON.stringify(clean)) {
      fixed.push('settings.superDropApps');
      s.superDropApps = clean;
    }
  }
  /* settings.trayActions 是托盘快捷项的 id 数组。缺省（从未保存）保持
   * 缺省，让主进程走默认四项；只有字段存在但形状/值不对时才收敛，
   * 且允许空数组（用户主动把快捷项全关掉）。 */
  if (s && typeof s === 'object' && !Array.isArray(s)
    && Object.prototype.hasOwnProperty.call(s, 'trayActions')) {
    const raw = s.trayActions;
    const clean = TrayActions.normalize(raw);
    if (JSON.stringify(raw) !== JSON.stringify(clean)) {
      fixed.push('settings.trayActions');
      s.trayActions = clean;
    }
  }
  return { data: out, fixed };
}

module.exports = { sanitizeStoreShape };
