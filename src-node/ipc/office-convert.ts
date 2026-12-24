/* 文档转换域：Word/Excel/PPT ↔ PDF（LibreOffice 优先，Office COM 兜底）。
 *
 * 【为什么两个引擎】LibreOffice 免费、可静默、跨版本一致，但用户常常没装；
 * Office COM 精度高、字体与版式最准，但要求装了 Microsoft Office 且
 * 容易卡在"文件被占用/宏安全"上。两个都在时优先 LibreOffice：
 * 它不会因为 COM 权限弹窗卡住，也不会把用户的 Office 拉起来。
 *
 * 【拆分纪律】与已拆的 sys-info / exec-process / net-lan 等一致：
 * · 整段照抄，只做机械替换（外部能力通过 ctx 注入）
 * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里
 */
import path = require('path');
import pathGuard = require('../lib/path-guard');

const { app } = require('electron') as { app: { getPath(name: string): string } };
const fs = require('fs') as typeof import('fs');
const { spawnSync } = require('child_process') as {
  spawnSync(command: string, args: string[], options: { windowsHide: boolean; timeout: number; encoding: string }): { stdout?: string | null; stderr?: string | null };
};
const fsp = require('fs/promises') as typeof import('fs/promises');

interface ChannelsLike { OFFICE: { STATUS: string; CONVERT: string } }
const CH = require('../lib/channels').CHANNELS as ChannelsLike;

interface RunCmdResult { code?: number; stdout?: string; stderr?: string }
interface RunCmdOptions { timeout?: number; throwOnNonZero?: boolean }
interface PsResult { stdout: string; stderr: string }
interface TempNamesLike { uniqTmpDir(opts: { tempDir: string }): string }
interface OfficeCtx {
  handle: (channel: string, fn: (...args: never[]) => unknown) => void;
  runCmd: (cmd: string, args: string[], opts?: RunCmdOptions) => Promise<RunCmdResult>;
  ps: (script: string, timeout?: number) => Promise<PsResult>;
  fmtErr: (e: unknown) => string;
  pathExists: (p: string) => Promise<boolean>;
  tempNames: TempNamesLike;
  uniqueTarget: (dir: string, base: string) => Promise<string>;
  moveFile: (from: string, to: string) => Promise<unknown>;
}
interface OfficeStatus { soffice: string | null; office: boolean }
interface ConvertResult { input: string; out: string | null; ok: boolean; err: string }
interface ConvertResponse { engine: string; results: ConvertResult[] }
interface ConvertPayload { files?: unknown; target?: unknown; outDir?: unknown }
interface StatusCache { at: number; data: OfficeStatus }

export = function register(ctx: OfficeCtx) {
  const {
    handle, runCmd, fmtErr, pathExists, tempNames, uniqueTarget, moveFile, ps,
  } = ctx;

  /* ================= IPC: Office 文档转换（LibreOffice / Office COM 双引擎） ================= */
  function findSoffice(): string | null {
    const candidates = [
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'LibreOffice', 'program', 'soffice.exe'),
    ];
    for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch (err) { /* 继续探测下一个候选路径 */ } }
    try {
      const r = spawnSync('where', ['soffice'], { windowsHide: true, timeout: 5000, encoding: 'utf8' });
      const p = (r.stdout || '').split(/\r?\n/).find(l => l.trim().toLowerCase().endsWith('soffice.exe'));
      if (p) return p.trim();
    } catch (err) { /* where 不可用时按未安装处理 */ }
    return null;
  }
  let officeStatusCache: StatusCache | null = null;
  handle(CH.OFFICE.STATUS, async () => {
    /* 探测 Office COM 要拉起一次 PowerShell + Word.Application（冷机 1~3 秒）。
     * 文档转换页、诊断页反复查询时直接复用 5 分钟内的结果，避免每次切页卡顿。 */
    if (officeStatusCache && Date.now() - officeStatusCache.at < 300000) {
      return Object.assign({}, officeStatusCache.data);
    }
    const soffice = findSoffice();
    /* 【必须用 throwOnNonZero，否则恒为 true】
     * 原写法靠 PowerShell 里 `catch{exit 1}` 表达「没装 Office」，但 runCmd 默认
     * 对非零退出码**不抛异常**（只要进程有输出），于是 try 永远成功、office 恒 true ——
     * 没装 Office 的机器上「Office 可用」是错的，用户随后选 COM 引擎转换全失败。
     * 这里打开 throwOnNonZero，让退出码真正变成异常。 */
    let office = false;
    try {
      await runCmd('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        'try{$w=New-Object -ComObject Word.Application;$w.Quit();exit 0}catch{exit 1}'],
      { timeout: 20000, throwOnNonZero: true });
      office = true;
    } catch (err) { office = false; }
    const data: OfficeStatus = { soffice, office };
    officeStatusCache = { at: Date.now(), data };
    return Object.assign({}, data);
  });

  handle(CH.OFFICE.CONVERT, async (e, payload: ConvertPayload) => {
    const { files, target, outDir } = payload;
    const soffice = findSoffice();
    if (!Array.isArray(files) || !files.length) throw new Error('请选择要转换的文件');
    if (typeof outDir !== 'string' || !outDir.trim()) throw new Error('缺少输出目录');
    /* 与 fs:mkdir 同口径：转换输出目录也要过系统保护位置检查（R24-13）。 */
    const outProt = pathGuard.isProtectedForModify(outDir);
    if (outProt.protected || pathGuard.isCriticalPath(outDir)) {
      throw new Error('输出目录受系统保护：' + (outProt.reason || outDir));
    }
    /* target 会拼进输出文件名与 soffice 参数；只允许纯扩展名，避免路径穿越与选项注入。 */
    if (typeof target !== 'string' || !/^[a-z0-9]{2,8}$/i.test(target)) {
      throw new Error('目标格式不合法：' + String(target));
    }
    await fsp.mkdir(outDir, { recursive: true });
    if (soffice) {
      return convertWithLibreOffice(soffice, files, target, outDir);
    }
    return convertWithCom(files, target, outDir);
  });

  async function convertWithLibreOffice(soffice: string, files: unknown[], target: string, outDir: string): Promise<ConvertResponse> {
    const results: ConvertResult[] = [];
    for (const f of files) results.push(await convertOneSoffice(soffice, f, target, outDir));
    return { engine: 'LibreOffice', results };
  }

  async function findProducedFile(stage: string, inputFile: string, target: string): Promise<string> {
    const produced = path.join(stage, path.basename(inputFile).replace(/\.[^.]+$/, '') + '.' + target);
    if (await pathExists(produced)) return produced;
    let cands: string[] = [];
    try {
      const names = await fsp.readdir(stage);
      const srcName = path.basename(inputFile).toLowerCase();
      cands = names.filter((n) => n.toLowerCase() !== srcName).map((n) => path.join(stage, n));
    } catch (e) { cands = []; }
    if (cands.length === 1) return cands[0];
    if (cands.length > 1) {
      const hit = cands.find((c) => path.extname(c).toLowerCase() === '.' + String(target).toLowerCase());
      if (hit) return hit;
    }
    return produced;
  }

  async function convertOneSoffice(soffice: string, f: unknown, target: string, outDir: string): Promise<ConvertResult> {
    if (typeof f !== 'string' || !f.trim()) throw new Error('文件路径不合法：' + String(f));
    if (f.trim().startsWith('-')) throw new Error('文件名不能以短横线开头：' + f);
    const stage = tempNames.uniqTmpDir({ tempDir: app.getPath('temp') });
    try {
      await fsp.mkdir(stage, { recursive: true });
      /* 保留退出码：soffice 转换失败时退出码非零，而 runCmd 默认不抛 */
      const conv = await runCmd(soffice, ['--headless', '--norestore', '--convert-to', target, '--outdir', stage, f], { timeout: 180000 });
      /* 不按「源基名.扩展名」猜产出文件名：先按预期名找，找不到再找 stage 里的唯一产出。 */
      const produced = await findProducedFile(stage, f, target);
      if (!(await pathExists(produced))) {
        const tail = (conv.stderr || conv.stdout || '').split(/\r?\n/).filter((l) => l.trim()).slice(-2).join(' ');
        return {
          input: f, out: null, ok: false,
          err: '转换未产出文件' + (conv.code ? '（soffice 退出码 ' + conv.code + '）' : '') +
            (tail ? '：' + tail : '（格式可能不支持）'),
        };
      }
      const out = await uniqueTarget(outDir, path.basename(produced));
      await fsp.mkdir(path.dirname(out), { recursive: true });
      /* 跨盘同样不能裸 rename（stage 在 %TEMP%，outDir 可能在别的盘） */
      await moveFile(produced, out);
      return { input: f, out, ok: true, err: '' };
    } catch (err) {
      return { input: f, out: null, ok: false, err: fmtErr(err) };
    } finally {
      await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
    }
  }

  function comScriptFor(ext: string, target: string, inP: string, outP: string): string {
    const isInPdf = ext === '.pdf';
    const isMsDoc = ['.doc', '.docx', '.rtf', '.txt'].includes(ext);
    const isMsXls = ['.xls', '.xlsx', '.csv'].includes(ext);
    const isMsPpt = ['.ppt', '.pptx'].includes(ext);
    if (isInPdf && target === 'docx') {
      return `$w=New-Object -ComObject Word.Application;$w.Visible=$false;$w.DisplayAlerts=0;try{$d=$w.Documents.Open('${inP}',$false,$true);$d.SaveAs2('${outP}',16);$d.Close($false);[Console]::WriteLine('OK')}finally{$w.Quit()}`;
    }
    if (isMsDoc && target === 'pdf') {
      return `$w=New-Object -ComObject Word.Application;$w.Visible=$false;$w.DisplayAlerts=0;try{$d=$w.Documents.Open('${inP}',$false,$true);$d.SaveAs2('${outP}',17);$d.Close($false);[Console]::WriteLine('OK')}finally{$w.Quit()}`;
    }
    if (isMsXls && target === 'pdf') {
      return `$e=New-Object -ComObject Excel.Application;$e.Visible=$false;$e.DisplayAlerts=$false;try{$b=$e.Workbooks.Open('${inP}',0,$true);$b.ExportAsFixedFormat(0,'${outP}');$b.Close($false);[Console]::WriteLine('OK')}finally{$e.Quit()}`;
    }
    if (isMsPpt && target === 'pdf') {
      return `$p=New-Object -ComObject PowerPoint.Application;try{$pres=$p.Presentations.Open('${inP}',$true,$false,$false);$pres.SaveAs('${outP}',32);$pres.Close();[Console]::WriteLine('OK')}finally{$p.Quit()}`;
    }
    return '';
  }

  function comErrorText(err: unknown): string {
    let msg = '';
    if (err && typeof err === 'object' && 'message' in err) msg = String((err as { message?: unknown }).message || '');
    return msg.includes('Cannot create') || /0x80040154/.test(msg)
      ? '未检测到 Microsoft Office，请安装 Office 或 LibreOffice'
      : fmtErr(err);
  }

  async function convertOneCom(f: unknown, target: string, outDir: string): Promise<ConvertResult> {
    /* COM 分支逐条转换，单个条目的类型错误只记失败不拖垮整批。 */
    if (typeof f !== 'string' || !f.trim()) {
      return { input: String(f), out: null, ok: false, err: '文件路径不合法' };
    }
    const ext = path.extname(f).toLowerCase();
    const base = path.basename(f).replace(/\.[^.]+$/, '');
    /* 输出名必须唯一：输出目录常常就是源文件目录，同基名异扩展很常见。 */
    let out: string;
    try { out = await uniqueTarget(outDir, base + '.' + target); }
    catch (e) { return { input: f, out: null, ok: false, err: '输出路径非法：' + fmtErr(e) }; }
    const inP = f.replace(/'/g, "''"), outP = out.replace(/'/g, "''");
    const script = comScriptFor(ext, target, inP, outP);
    if (!script) {
      return { input: f, out: null, ok: false, err: `COM 引擎不支持 ${ext} → ${target}（安装 LibreOffice 可支持更多格式）` };
    }
    try {
      const r = await ps(script, 180000);
      const ok = await pathExists(out);
      if (!ok) await fsp.rm(out, { force: true }).catch(() => {});
      return { input: f, out: ok ? out : null, ok, err: ok ? '' : (r.stdout + r.stderr).slice(-200) || '转换失败（文件可能受密码保护）' };
    } catch (err) {
      /* ps() 超时/抛异常时同样清掉本次新建的失败产物。 */
      try { await fsp.rm(out, { force: true }); } catch (e2) { /* 清理失败不覆盖原始转换错误 */ }
      return { input: f, out: null, ok: false, err: comErrorText(err) };
    }
  }

  async function convertWithCom(files: unknown[], target: string, outDir: string): Promise<ConvertResponse> {
    const results: ConvertResult[] = [];
    for (const f of files) results.push(await convertOneCom(f, target, outDir));
    return { engine: 'Office COM', results };
  }

  return {};
};