'use strict';
/* 开机加速建议：把自启项按「名称 / 命令行线索」分成保留、可考虑、待确认三类。
 * 只根据名称做保守提示，不代替用户做决定，也不直接改系统。 */
(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /** @type {any} */
    const g = root;
    g.StartupAdvice = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /* 英文词加边界，避免 amd/intel 命中普通单词；KEEP 不含泛化的「驱动」。 */
  const KEEP_RE = /\b(security|defender|antivirus|ctfmon|realtek|audio|touchpad|synaptics|elan|nvidia|amd|intel|display|bluetooth|wireless|wifi|driver)\b|杀毒|安全卫士|火绒|360安全|输入法|声卡|显卡|蓝牙|网卡/i;
  const OPTIONAL_RE = /(update|updater|升级|更新|helper|tray|托盘|cloud|sync|同步|网盘|crash|report|反馈|telemetry|music|itunes|steam|game|qq|wechat|微信|钉钉|feishu|disk|鲁大师|驱动人生|驱动精灵|驱动总裁)/i;
  const UPDATER_FIRST_RE = /(驱动人生|驱动精灵|驱动总裁|鲁大师|update|updater|升级|更新)/i;
  function classify(name, cmd) {
    const text = String(name || '') + ' ' + String(cmd || '');
    if (UPDATER_FIRST_RE.test(text)) return 'optional';
    if (KEEP_RE.test(text)) return 'keep';
    if (OPTIONAL_RE.test(text)) return 'optional';
    return 'review';
  }
  function pushItem(items, seen, name, source, cmd, canDisable) {
    const n = String(name || '').trim();
    if (!n) return;
    const key = source + '\u0000' + n;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ name: n, source, cmd: String(cmd || ''), level: classify(n, cmd), canDisable: !!canDisable });
  }
  function addRun(items, seen, run) {
    for (const r of (Array.isArray(run) ? run : [])) pushItem(items, seen, r && r.name, 'run', r && r.cmd, true);
  }
  function addDirs(items, seen, inv) {
    const dirs = (inv && inv.startupDirs) || [];
    for (const d of dirs) for (const it of (d.items || [])) pushItem(items, seen, it && it.name, d.label || 'startup', '', false);
  }
  function addTasks(items, seen, inv) {
    for (const t of ((inv && inv.tasks) || [])) pushItem(items, seen, t && t.name, 'task', t && t.path, false);
  }
  function addServices(items, seen, inv) {
    for (const s of ((inv && inv.services) || [])) pushItem(items, seen, s && s.displayName, 'service', s && s.name, false);
  }
  function collectItems(inv, run) {
    const items = [], seen = new Set();
    addRun(items, seen, run);
    addDirs(items, seen, inv);
    addTasks(items, seen, inv);
    addServices(items, seen, inv);
    return items;
  }
  function summarize(items) {
    const count = { keep: 0, optional: 0, review: 0 };
    for (const it of items) count[it.level]++;
    const rank = { optional: 0, review: 1, keep: 2 };
    const ordered = items.slice().sort((a, b) => (rank[a.level] - rank[b.level]) || 0);
    return { total: items.length, keep: count.keep, optional: count.optional, review: count.review, items: ordered };
  }
  function analyze(inv, run) { return summarize(collectItems(inv, run)); }
  return { classify, analyze };
});