'use strict';
/* 参数方案：把工具页的一堆设置存成命名方案，下次一键套用。
 *
 * ============ 解决什么 ============
 * 图片压缩要重设质量/尺寸，视频压制要重选编码/CRF/分辨率/预设 ——
 * 每次都从头调一遍，而用户其实长期就用那两三套配置。
 *
 * ============ 三个设计约束 ============
 * ① **方案是纯数据**：只存「字段名 → 值」的平面对象，不存 DOM、不存闭包。
 *    这样才能跨重启保存、能跑测试、也能被导入导出（后续可加）。
 * ② **不认识的字段要丢掉，不是照单全收**：工具页改版后，旧方案里可能
 *    留着已经不存在的字段。原样套用会让实现读到 undefined 而静默用默认值，
 *    用户以为"方案生效了"其实没有。显式丢弃 + 报告更可信。
 * ③ **缺失字段不填**：方案里没有的字段保持界面当前值。用户存方案时
 *    只关心他改过的那几项，"没存的别动"比"重置成默认"更符合预期。
 */

(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.Presets = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MAX_PRESETS = 20;      // 每个工具最多存这些套，再多界面就难找了
  const MAX_NAME_LEN = 40;
  const MAX_VALUE_LEN = 500;   // 单个字段值（防止把整段文本当参数存进来）

  /** 方案名规范化：去空白、限长、空则给默认名 */
  function normalizeName(name, fallback) {
    const s = String(name == null ? '' : name).trim().replace(/\s+/g, ' ');
    if (!s) return String(fallback || '').slice(0, MAX_NAME_LEN);
    return s.slice(0, MAX_NAME_LEN);
  }

  /**
   * 规范化一组参数值。
   * 只保留「已知字段」——`allowed` 由调用方给出（工具页的字段清单）。
   * @param {Object} values 原始参数
   * @param {string[]} allowed 该工具认可的字段名
   * @returns {{clean:Object, dropped:string[]}} dropped 是被丢弃的字段名
   */
  function cleanValues(values, allowed) {
    const out = {};
    const dropped = [];
    const allow = Array.isArray(allowed) ? allowed : [];
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      return { clean: out, dropped };
    }
    for (const [k, v] of Object.entries(values)) {
      if (allow.indexOf(k) < 0) { dropped.push(k); continue; }
      /* 【值必须是标量】把对象/数组存进去，套用时还原不了，
       * 而且会让 store 无限膨胀。字符串超长也截断。 */
      if (v == null) continue;
      if (typeof v === 'object') { dropped.push(k); continue; }
      if (typeof v === 'string' && v.length > MAX_VALUE_LEN) {
        out[k] = v.slice(0, MAX_VALUE_LEN);
        continue;
      }
      out[k] = v;
    }
    return { clean: out, dropped };
  }

  /**
   * 往方案列表里加/更新一套。
   * 同名视为"覆盖"——用户存第二遍同名方案时预期是更新，不是多一条。
   * @returns {{list:Array, error:string}} error 非空表示没加进去
   */
  function upsert(list, name, values, allowed) {
    const arr = Array.isArray(list) ? list.slice() : [];
    const nm = normalizeName(name);
    if (!nm) return { list: arr, error: 'name-empty' };
    const { clean } = cleanValues(values, allowed);
    if (!Object.keys(clean).length) return { list: arr, error: 'no-values' };

    const at = arr.findIndex((p) => p && p.name === nm);
    const entry = { name: nm, values: clean, at: Date.now() };
    if (at >= 0) { arr[at] = entry; return { list: arr, error: '' }; }
    if (arr.length >= MAX_PRESETS) return { list: arr, error: 'too-many' };
    arr.push(entry);
    return { list: arr, error: '' };
  }

  /** 删掉一套（按名字） */
  function remove(list, name) {
    const arr = Array.isArray(list) ? list : [];
    return arr.filter((p) => p && p.name !== name);
  }

  /**
   * 取出要套用的值：**只返回方案里有的字段**。
   * 调用方拿到的对象应逐字段写回界面，没出现的字段保持不动。
   */
  function valuesToApply(preset, allowed) {
    if (!preset || !preset.values) return {};
    return cleanValues(preset.values, allowed).clean;
  }

  /**
   * 校验一份从 store 读出来的方案列表。
   * 手改 store 或旧版本残留可能让列表里混入 null/字符串/缺 values 的项，
   * 这些在界面上会渲染成一行空白并在点击时抛错。
   * @returns {Array} 只保留结构完整的项
   */
  function sanitizeList(raw, allowed) {
    const arr = Array.isArray(raw) ? raw : [];
    const out = [];
    for (const p of arr) {
      if (!p || typeof p !== 'object' || Array.isArray(p)) continue;
      const nm = normalizeName(p.name);
      if (!nm) continue;
      const { clean } = cleanValues(p.values, allowed);
      if (!Object.keys(clean).length) continue;
      out.push({ name: nm, values: clean, at: Number(p.at) || 0 });
      if (out.length >= MAX_PRESETS) break;
    }
    return out;
  }

  return { normalizeName, cleanValues, upsert, remove, valuesToApply, sanitizeList, MAX_PRESETS, MAX_NAME_LEN };
});
