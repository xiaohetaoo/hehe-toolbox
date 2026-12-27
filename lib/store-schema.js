'use strict';
/* 渲染层**可写**的 store 路径白名单 —— 「哪个键能写」的唯一来源。
 *
 * ============ 为什么需要 ============
 * 原来 store:set 用的是**黑名单**：只拦住 updateCache / envInstalled /
 * settings.dangerousCaps 等少数几个键，除此之外任何键、任何层级、任意长度
 * 都能从页面写进 hehe-data.json。问题有三：
 *   ① 新加一个主进程专属键时，忘了加进黑名单就等于开了旁路（fail open）；
 *   ② 页面可以凭空造出 `whatever.deep.path` 这种键，落盘后永远没人读，
 *      数据文件只会越长越脏；
 *   ③ 历史上真正在用的顶层命名空间（festival、onboard、toolParams…）
 *      从来没有在一处声明过，只能靠 grep 源码才知道都有哪些。
 * 改成白名单后：表里没有的一律拒绝（fail closed），新键必须在这里登记，
 * 登记处也就是「键清单」本身。
 *
 * ============ 与 store-defaults 的分工 ============
 *   lib/store-defaults.js  —— 负责**形状**（哪个键是数组、哪个是对象），
 *                             供 main 建初值、store-shape 规整、config-bundle 判类型；
 *   本文件                 —— 负责**权限**（哪个键允许页面写、能写到第几层）。
 * 两份都必须改，是刻意的：加一个键要同时回答「长什么样」和「谁能写」，
 * 少回答一个就会被拒或被测试打红。
 */

/* 主进程专属命名空间：页面永远不能写，只能用各自的专用通道
 * （dangerous:set / ffmpeg:pick / env:* / update:*）。
 * 它们不进 NAMESPACES，这里单独列出来是为了让"为什么没有它"有据可查。 */
const MAIN_OWNED = Object.freeze([
  'schemaVersion',   // 数据格式版本，migrations 维护
  'updateCache',     // 更新检查缓存，由 update 流程写
  'envInstalled',    // 依赖安装状态，ENV.CLEAN/REMOVE 按其中的 dir 删文件
  'envApplied',      // 环境变量已应用记录
  'envVarsBackup',   // 环境变量回滚备份
]);

/* settings 下的主进程专属子键：页面改这些会绕过校验/确认流程。 */
const MAIN_OWNED_SETTINGS = Object.freeze(['dangerousCaps', 'ffmpegPath', 'ffprobePath']);

/* 命名空间表。
 *   whole  —— 只允许整体写（数组型/映射型，页面总是整份覆盖）
 *   sub    —— 允许写到第二层，值为该层允许的名字数组；'*' 表示自由键袋
 *   depth  —— 最大层数（含第一层），默认 2
 *
 * 每个条目的注释写"谁在写"，将来键失效时能判断该删还是该留。 */
const NAMESPACES = Object.freeze({
  // 设置页与各工具页共用的键值袋（prefs/theme/recPrefs/…），自由子键
  settings: { sub: '*', depth: 3 },
  // 首页收藏 / 最近使用 / 快捷启动 / 自定义命令 / 剪贴板历史 / 笔记 / 自启备份
  favorites: { whole: true },
  recents: { whole: true },
  recentsPinned: { whole: true },
  quicklaunch: { whole: true },
  commands: { whole: true },
  clipHistory: { whole: true },
  notes: { whole: true },
  autostartBackup: { whole: true },
  // 操作记录与撤销：最近改过的系统设置及撤销载荷，整份写
  opHistory: { whole: true },
  // 用户在首页拖拽排序的结果：{ 模块 id: [工具 id…] }，整份写
  toolOrder: { whole: true },
  // 批量重命名的暂存表，进程崩溃后可续跑；整份写
  renameStaged: { whole: true },
  // 卡片「右键 → 隐藏」的黑名单（lib/card-menu.js 整份写）
  hiddenTools: { whole: true },
  // 节日/纪念日横幅：开关、名单、今天已静音的日期
  festival: { sub: ['enabled', 'anniversaries', 'mute'] },
  // 首次使用引导的进度记录；homeGuide 为首页引导卡的展示次数与「知道了」状态
  onboard: { sub: ['guide', 'homeGuide'] },
  // 每个工具页的输入参数快照：toolParams.<工具 id>
  toolParams: { sub: '*' },
});

/* 原型污染类路径：任何一段命中都直接拒绝。 */
const BAD_SEGMENTS = Object.freeze(['__proto__', 'constructor', 'prototype']);

/* 路径长度上限。正常键最长的是 toolParams.<工具 id>（约 40 字符），
 * 120 是留足余量后的硬上限 —— 超长键没有任何合法用途，只会把数据文件撑脏。 */
const MAX_KEY_LEN = 120;
const MAX_SEGMENT_LEN = 64;
/* 段首字符必须是字母（工具 id 均为字母开头），避免 ".."、"" " 1x" 之类。 */
const SEGMENT_RE = /^[A-Za-z][A-Za-z0-9_-]*$/;

/** 拒绝时抛的错误：带 code，调用方与测试不必去匹配中文文案。 */
function deny(code, message) {
  /* Error 上没有 code 字段（TS 侧报 TS2339），这里显式断言成 any 再挂：
   * 约定的错误形状是 { message, code }，调用方按 code 分支。 */
  const err = /** @type {any} */ (new Error(message));
  err.code = code;
  return err;
}

/**
 * 把 store 键切成段并做结构校验（不看命名空间白名单）。
 * @param {unknown} key
 * @returns {string[]}
 */
function splitKey(key) {
  if (typeof key !== 'string') throw deny('STORE_KEY_TYPE', '存储键必须是字符串');
  if (!key) throw deny('STORE_KEY_EMPTY', '存储键不能为空');
  if (key.length > MAX_KEY_LEN) throw deny('STORE_KEY_LONG', '存储键过长');
  const parts = key.split('.');
  for (const p of parts) {
    if (!p) throw deny('STORE_KEY_EMPTY_SEGMENT', '存储键不能有空段');
    if (p.length > MAX_SEGMENT_LEN) throw deny('STORE_KEY_LONG', '存储键过长');
    if (BAD_SEGMENTS.includes(p)) throw deny('STORE_KEY_FORBIDDEN', '该存储路径不可用');
    if (!SEGMENT_RE.test(p)) throw deny('STORE_KEY_CHARSET', '存储键只能含字母、数字、下划线、短横线');
  }
  return parts;
}

/**
 * 校验「页面能不能写这个键」，返回切好的段。
 * 结构不合法或不在白名单里都会抛错，错误上带 code：
 *   STORE_KEY_*    —— 路径本身不合法
 *   STORE_MAIN_OWNED —— 主进程专属，页面上应改用专用通道
 * @param {unknown} key
 * @returns {string[]}
 */
function writableKeyParts(key) {
  const parts = splitKey(key);
  const [head, second] = parts;
  if (MAIN_OWNED.includes(head)) throw deny('STORE_MAIN_OWNED', '该存储路径由主进程管理，不能从页面修改');
  const ns = NAMESPACES[head];
  if (!ns) throw deny('STORE_KEY_UNKNOWN', '未登记的存储键，不能从页面写入');
  if (parts.length > (ns.depth || 2)) throw deny('STORE_KEY_DEPTH', '存储键层级过深');
  if (ns.whole) {
    if (parts.length !== 1) throw deny('STORE_KEY_DEPTH', '该存储键只能整体写入');
    return parts;
  }
  if (head === 'settings' && MAIN_OWNED_SETTINGS.includes(second)) {
    throw deny('STORE_MAIN_OWNED', '该设置项由主进程管理，请使用对应功能入口');
  }
  if (ns.sub !== '*') {
    if (parts.length > 1 && !ns.sub.includes(second)) {
      throw deny('STORE_KEY_SUB', '该存储键的子项未登记');
    }
  }
  return parts;
}

/** 布尔版，给"只想判断"的调用方用（不抛错）。 */
function isWritableKey(key) {
  try { writableKeyParts(key); return true; } catch (e) { return false; }
}

module.exports = {
  NAMESPACES,
  MAIN_OWNED,
  MAIN_OWNED_SETTINGS,
  MAX_KEY_LEN,
  splitKey,
  writableKeyParts,
  isWritableKey,
};