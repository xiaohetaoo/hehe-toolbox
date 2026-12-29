/* 反馈诊断文本拼装（TypeScript 源）。 */
interface ReportText {
  title: string; time: string; version: string; system: string; runtime: string;
  lang: string; engines: string; apps: string; crash: string; type: string; desc: string;
  ready: string; missing: string; unknown: string; yes: string; no: string;
  crashNone: string; crashLast: string; crashCount: string; noDesc: string;
  types: Record<string, string>; hint: string;
}
const TEXT: Record<'zh' | 'en', ReportText> = {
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
function pick(v: unknown, unknownLabel: string): string {
  if (v === null || v === undefined || v === '') return unknownLabel;
  return String(v);
}
export function stamp(now?: unknown): string {
  const t = now instanceof Date ? now : new Date();
  const p = (n: number): string => (n < 10 ? '0' : '') + n;
  return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate()) + ' ' + p(t.getHours()) + ':' + p(t.getMinutes());
}
export function redactPath(p: unknown): string {
  const s = String(p || '');
  if (!s) return '';
  let out = s.replace(/^([A-Za-z]:)\\Users\\[^\\]+/i, '$1\\Users\\%USER%');
  out = out.replace(/^\/(Users|home)\/[^/]+/i, '/$1/%USER%');
  return out;
}
function engineLine(eng: { ffmpeg?: unknown; office?: unknown } | null | undefined, t: ReportText): string {
  const part = (label: string, v: unknown): string => label + ' ' + (v === true ? t.ready : v === false ? t.missing : t.unknown);
  return part('FFmpeg', eng && eng.ffmpeg) + ' · ' + part('Office', eng && eng.office);
}
function crashLine(crash: { lastSessionCrashed?: unknown; count?: unknown } | null | undefined, t: ReportText): string {
  if (!crash || !crash.count) return t.crashNone;
  const bits: string[] = [];
  if (crash.lastSessionCrashed) bits.push(t.crashLast);
  bits.push(t.crashCount.replace('{n}', String(crash.count)));
  return bits.join(' · ');
}
export interface ReportInput {
  lang?: 'zh' | 'en'; now?: Date; version?: unknown; platform?: unknown; arch?: unknown;
  electron?: unknown; node?: unknown; chrome?: unknown; uiLang?: unknown;
  engines?: { ffmpeg?: unknown; office?: unknown } | null;
  apps?: { ready?: unknown; total?: unknown } | null;
  crash?: { lastSessionCrashed?: unknown; count?: unknown; latest?: unknown } | null;
  type?: string; desc?: unknown;
}
export function buildReport(input?: ReportInput | null): string {
  const o = input || {};
  const lang: 'zh' | 'en' = o.lang === 'en' ? 'en' : 'zh';
  const t = TEXT[lang];
  const unknownLabel = t.unknown;
  const lines: string[] = [];
  lines.push(t.title);
  lines.push('='.repeat(38));
  lines.push(t.time + ': ' + stamp(o.now));
  lines.push(t.version + ': ' + pick(o.version, unknownLabel));
  const sys = [pick(o.platform, unknownLabel), pick(o.arch, '')].filter(Boolean).join(' / ');
  lines.push(t.system + ': ' + sys);
  const rt = [o.electron && ('Electron ' + String(o.electron)), o.node && ('Node ' + String(o.node)), o.chrome && ('Chrome ' + String(o.chrome))]
    .filter(Boolean).join(' / ');
  lines.push(t.runtime + ': ' + pick(rt, unknownLabel));
  lines.push(t.lang + ': ' + pick(o.uiLang, unknownLabel));
  lines.push(t.engines + ': ' + engineLine(o.engines, t));
  const apps = o.apps || {};
  lines.push(t.apps + ': ' + pick(apps.ready, '0') + '/' + pick(apps.total, '0'));
  lines.push(t.crash + ': ' + crashLine(o.crash, t));
  const typeLabel = t.types[o.type || ''] || t.types.other;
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
export function textOf(lang: unknown): ReportText { return TEXT[lang === 'en' ? 'en' : 'zh']; }