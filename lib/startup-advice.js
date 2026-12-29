'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["StartupAdvice"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.classify = classify;
  exports.analyze = analyze;
  const KEEP_RE = /\b(security|defender|antivirus|ctfmon|realtek|audio|touchpad|synaptics|elan|nvidia|amd|intel|display|bluetooth|wireless|wifi|driver)\b|杀毒|安全卫士|火绒|360安全|输入法|声卡|显卡|蓝牙|网卡/i;
  const OPTIONAL_RE = /(update|updater|升级|更新|helper|tray|托盘|cloud|sync|同步|网盘|crash|report|反馈|telemetry|music|itunes|steam|game|qq|wechat|微信|钉钉|feishu|disk|鲁大师|驱动人生|驱动精灵|驱动总裁)/i;
  const UPDATER_FIRST_RE = /(驱动人生|驱动精灵|驱动总裁|鲁大师|update|updater|升级|更新)/i;
  function classify(name, cmd) {
      const text = String(name || '') + ' ' + String(cmd || '');
      if (UPDATER_FIRST_RE.test(text))
          return 'optional';
      if (KEEP_RE.test(text))
          return 'keep';
      if (OPTIONAL_RE.test(text))
          return 'optional';
      return 'review';
  }
  function pushItem(items, seen, name, source, cmd, canDisable) {
      const n = String(name || '').trim();
      if (!n)
          return;
      const key = source + '\u0000' + n;
      if (seen.has(key))
          return;
      seen.add(key);
      items.push({ name: n, source, cmd: String(cmd || ''), level: classify(n, cmd), canDisable: !!canDisable });
  }
  function collectRun(run, items, seen) {
      for (const r of (Array.isArray(run) ? run : []))
          pushItem(items, seen, r && r.name, 'run', r && r.cmd, true);
  }
  function collectDirs(dirs, items, seen) {
      for (const d of (dirs || []))
          for (const it of (d.items || []))
              pushItem(items, seen, it && it.name, String(d.label || 'startup'), '', false);
  }
  function collectRows(rows, source, items, seen) {
      for (const t of (rows || []))
          pushItem(items, seen, t && t.name, source, t && t.path, false);
  }
  function collectServices(rows, items, seen) {
      for (const s of (rows || []))
          pushItem(items, seen, s && s.displayName, 'service', s && s.name, false);
  }
  function analyze(inv, run) {
      const items = [];
      const seen = new Set();
      const invObj = inv || {};
      collectRun(run, items, seen);
      collectDirs(invObj.startupDirs, items, seen);
      collectRows(invObj.tasks, 'task', items, seen);
      collectServices(invObj.services, items, seen);
      const count = { keep: 0, optional: 0, review: 0 };
      for (const it of items)
          count[it.level]++;
      const rank = { optional: 0, review: 1, keep: 2 };
      const ordered = items.slice().sort((a, b) => (rank[a.level] - rank[b.level]) || 0);
      return { total: items.length, keep: count.keep, optional: count.optional, review: count.review, items: ordered };
  }

  return exports;
});
