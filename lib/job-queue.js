'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["JobQueue"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.PREFIX_TIER = exports.TIERS = void 0;
  exports.tierOf = tierOf;
  exports.continuesOnLeave = continuesOnLeave;
  exports.showsInIndicator = showsInIndicator;
  exports.summarize = summarize;
  exports.fmtElapsed = fmtElapsed;
  exports.TIERS = {
      kill: {
          id: 'kill',
          leavesPage: 'kill',
          showInIndicator: false,
          descZh: '离开页面即停止',
          descEn: 'Stops when you leave the page',
      },
      bg: {
          id: 'bg',
          leavesPage: 'continue',
          showInIndicator: true,
          descZh: '离开页面后继续，可在任务列表查看',
          descEn: 'Keeps running after you leave; see the task list',
      },
      long: {
          id: 'long',
          leavesPage: 'continue',
          showInIndicator: true,
          descZh: '后台长时间运行，可随时取消',
          descEn: 'Runs in the background; cancel whenever you want',
      },
  };
  exports.PREFIX_TIER = {
      ping: 'kill', trace: 'kill', qs: 'kill', cs: 'kill', scan: 'kill',
      net: 'kill', speed: 'kill', port: 'kill',
      lanscan: 'kill', scanp: 'kill',
      exec: 'kill',
      img: 'bg', wm: 'bg', ocr: 'bg', bak: 'bg', dl: 'bg', dlg: 'bg',
      hash: 'bg', split: 'bg', merge: 'bg', zip: 'bg',
      crypt: 'bg',
      job: 'bg',
      dedupe: 'bg',
      dirscan: 'bg',
      empty: 'bg',
      tts: 'bg',
      avc: 'long', prs: 'long', vtr: 'long', rec: 'long',
      tgt: 'long',
      usn: 'long',
      dirmv: 'long',
      env: 'long',
  };
  function tierOf(jobId) {
      const id = String(jobId || '');
      const m = /^([a-z]+)/i.exec(id);
      const prefix = m ? m[1].toLowerCase() : '';
      return exports.PREFIX_TIER[prefix] || 'kill';
  }
  function continuesOnLeave(jobId) {
      const t = exports.TIERS[tierOf(jobId)];
      return !!(t && t.leavesPage === 'continue');
  }
  function showsInIndicator(jobId) {
      const t = exports.TIERS[tierOf(jobId)];
      return !!(t && t.showInIndicator);
  }
  function summarize(running, now) {
      const t = typeof now === 'number' ? now : Date.now();
      const source = Array.isArray(running) ? running : [];
      const list = source.filter((j) => {
          if (!j || typeof j !== 'object')
              return false;
          const id = j.id;
          return typeof id === 'string' && showsInIndicator(id);
      });
      const items = list.map((j) => ({
          id: j.id,
          label: String(j.label || ''),
          tier: tierOf(j.id),
          elapsedSec: j.startedAt ? Math.max(0, Math.round((t - j.startedAt) / 1000)) : 0,
          progress: typeof j.progress === 'number' ? Math.max(0, Math.min(100, j.progress)) : null,
      }));
      let summary = '';
      if (items.length === 1) {
          summary = items[0].label ? items[0].label + '（进行中）' : '1 个任务进行中';
      }
      else if (items.length > 1) {
          summary = items.length + ' 个任务进行中';
      }
      return { count: items.length, items, summary };
  }
  function fmtElapsed(sec, lang) {
      const s = Math.max(0, Math.round(Number(sec) || 0));
      const en = lang === 'en';
      if (s < 60)
          return en ? s + 's' : s + ' 秒';
      const m = Math.floor(s / 60);
      if (m < 60)
          return en ? m + ' min' : m + ' 分钟';
      return en
          ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min'
          : Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
  }

  return exports;
});
