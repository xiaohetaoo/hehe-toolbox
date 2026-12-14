'use strict';
/* 反馈诊断文本的拼装：把「版本 / 系统 / 引擎 / 软件库 / 崩溃」拼成一段可以
 * 直接贴进聊天窗口的纯文本。
 *
 * ============ 为什么是纯函数 ============
 * 这段文本会被用户复制出去发给别人，所以它必须满足三条硬要求，而三条都
 * 只能用「给定输入看输出」来验：
 *   ① 缺项不能变成 undefined / null —— 宁可写「未知」；
 *   ② 绝不带上用户名与主机名 —— 用户可能把这段贴到公开的 issue 里；
 *   ③ 中英两种界面下都要能读懂（维护者可能只懂一种）。
 * 所以拼装逻辑与「去哪儿取数据」分开：取数据在 js/tools/feedback.js，
 * 拼装在这里，测试直接喂假数据。
 *
 * ============ 隐私边界写在字段上，不靠调用方自觉 ============
 * 这个模块**没有** username / hostname 入参。不是忘了加，是刻意不给：
 * 一旦有了这个入参，某个调用方迟早会把它们塞进去，而诊断文本的外发
 * 属性又不会在代码里显式体现。路径另外过一遍 redactPath，把
 * C:\Users\张三\AppData\... 换成 %APPDATA%\...。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    /** @type {any} */
    const g = root;
    g.DiagReport = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const TEXT = {
    zh: {
      title: '核核工具箱 · 问题反馈',
      time: '时间', version: '版本', system: '系统', runtime: '运行时',
      lang: '界面语言', engines: '引擎', apps: '软件库', crash: '崩溃日志',
      type: '问题类型', desc: '问题描述',
      ready: '已就绪', missing: '未就绪', unknown: '未知',
      yes: '有', no: '无', crashNone: '最近没有崩溃记录',
      crashLast: '上次会话异常退出', crashCount: '{n} 份日志',
      noDesc: '（未填写）',
      types: { bug: '功能异常', ui: '界面问题', idea: '功能建议', other: '其他' },
      hint: '这段文字里不含用户名与主机名；路径里的账户名已替换成 %APPDATA%。',
    },
    en: {
      title: 'Hehe Toolbox · Problem Report',
      time: 'Time', version: 'Version', system: 'System', runtime: 'Runtime',
      lang: 'UI language', engines: 'Engines', apps: 'App library', crash: 'Crash logs',
      type: 'Type', desc: 'Description',
      ready: 'ready', missing: 'not ready', unknown: 'unknown',
      yes: 'yes', no: 'no', crashNone: 'No recent crash log',
      crashLast: 'Last session exited abnormally', crashCount: '{n} log(s)',
      noDesc: '(not filled in)',
      types: { bug: 'Bug', ui: 'UI issue', idea: 'Feature request', other: 'Other' },
      hint: 'This text contains no user or host name; account names in paths are replaced with %APPDATA%.',
    },
  };

  function pick(v, unknown) {
    if (v === null || v === undefined || v === '') return unknown;
    return String(v);
  }

  function stamp(now) {
    const t = now instanceof Date ? now : new Date();
    const p = (n) => (n < 10 ? '0' : '') + n;
    return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate())
      + ' ' + p(t.getHours()) + ':' + p(t.getMinutes());
  }

  /**
   * 把 C:\Users\张三\AppData\Roaming\... 之类换成 %USERPROFILE%\...
   * 只处理「用户目录前缀」，其余路径原样保留 —— 诊断需要知道文件在哪个
   * 分区/目录，过度打码会让它失去价值。
   * @param {string} p
   * @returns {string}
   */
  function redactPath(p) {
    const s = String(p || '');
    if (!s) return '';
    /* Windows：C:\Users\<name>\... ；盘符不限。 */
    let out = s.replace(/^([A-Za-z]:)\\Users\\[^\\]+/i, '$1\\Users\\%USER%');
    /* macOS / Linux：/Users/<name> 与 /home/<name>。 */
    out = out.replace(/^\/(Users|home)\/[^/]+/i, '/$1/%USER%');
    return out;
  }

  function engineLine(eng, t) {
    const part = (label, v) => label + ' ' + (v === true ? t.ready : v === false ? t.missing : t.unknown);
    return part('FFmpeg', eng && eng.ffmpeg) + ' · ' + part('Office', eng && eng.office);
  }

  function crashLine(crash, t) {
    if (!crash || !crash.count) return t.crashNone;
    const bits = [];
    if (crash.lastSessionCrashed) bits.push(t.crashLast);
    bits.push(t.crashCount.replace('{n}', String(crash.count)));
    return bits.join(' · ');
  }

  /**
   * 拼装诊断文本。
   * @param {Object} input
   * @param {'zh'|'en'} [input.lang]
   * @param {Date} [input.now]
   * @param {string} [input.version]
   * @param {string} [input.platform]
   * @param {string} [input.arch]
   * @param {string} [input.electron]
   * @param {string} [input.node]
   * @param {string} [input.chrome]
   * @param {string} [input.uiLang]
   * @param {{ffmpeg?:boolean|null,office?:boolean|null}} [input.engines]
   * @param {{ready?:number,total?:number}} [input.apps]
   * @param {{lastSessionCrashed?:boolean,count?:number,latest?:{name?:string,mtime?:number}}|null} [input.crash]
   * @param {'bug'|'ui'|'idea'|'other'} [input.type]
   * @param {string} [input.desc]
   * @returns {string}
   */
  function buildReport(input) {
    const o = input || {};
    const lang = o.lang === 'en' ? 'en' : 'zh';
    const t = TEXT[lang];
    const unknown = t.unknown;
    const lines = [];
    lines.push(t.title);
    lines.push('='.repeat(38));
    lines.push(t.time + ': ' + stamp(o.now));
    lines.push(t.version + ': ' + pick(o.version, unknown));
    const sys = [pick(o.platform, unknown), pick(o.arch, '')].filter(Boolean).join(' / ');
    lines.push(t.system + ': ' + sys);
    const rt = [o.electron && ('Electron ' + o.electron), o.node && ('Node ' + o.node), o.chrome && ('Chrome ' + o.chrome)]
      .filter(Boolean).join(' / ');
    lines.push(t.runtime + ': ' + pick(rt, unknown));
    lines.push(t.lang + ': ' + pick(o.uiLang, unknown));
    lines.push(t.engines + ': ' + engineLine(o.engines, t));
    const apps = o.apps || {};
    lines.push(t.apps + ': ' + pick(apps.ready, '0') + '/' + pick(apps.total, '0'));
    lines.push(t.crash + ': ' + crashLine(o.crash, t));
    const typeLabel = t.types[o.type] || t.types.other;
    lines.push(t.type + ': ' + typeLabel);
    lines.push('');
    lines.push(t.desc);
    lines.push('--------------------------------------');
    const desc = String(o.desc == null ? '' : o.desc).trim();
    lines.push(desc || t.noDesc);
    lines.push('--------------------------------------');
    lines.push(t.hint);
    return lines.join('\n');
  }

  /** 导出给测试/调用方用的文案表（只读用途）。 */
  function textOf(lang) { return TEXT[lang === 'en' ? 'en' : 'zh']; }

  return { buildReport, redactPath, textOf, stamp };
});