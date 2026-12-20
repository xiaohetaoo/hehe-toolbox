'use strict';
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

const path = require('path');
const { app } = require('electron');
const fs = require('fs');
/* 【spawnSync 而非 spawn】LibreOffice 与 Office COM 都是「跑完才继续」
 * 的同步转换，用 spawn 还要自己包 Promise 与超时，反而多一处可错的地方。 */
const { spawnSync } = require('child_process');
const fsp = require('fs/promises');
const CH = require('../lib/channels').CHANNELS;
const pathGuard = require('../lib/path-guard');

/**
 * @param {{handle: Function, runCmd: Function, ps: Function, fmtErr: Function,
 *          pathExists: Function, tempNames: any,
 *          uniqueTarget: Function, moveFile: Function}} ctx
 */
module.exports = function register(ctx) {
  const {
    handle, runCmd, fmtErr, pathExists, tempNames, uniqueTarget, moveFile, ps,
  } = ctx;

  /* ================= IPC: Office 文档转换（LibreOffice / Office COM 双引擎） ================= */
  function findSoffice() {
    const candidates = [
      'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
      'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'LibreOffice', 'program', 'soffice.exe')
    ];
    for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch (err) {} }
    try {
      const r = spawnSync('where', ['soffice'], { windowsHide: true, timeout: 5000, encoding: 'utf8' });
      const p = (r.stdout || '').split(/\r?\n/).find(l => l.trim().toLowerCase().endsWith('soffice.exe'));
      if (p) return p.trim();
    } catch (err) {}
    return null;
  }
  let officeStatusCache = null;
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
    const data = { soffice, office };
    officeStatusCache = { at: Date.now(), data };
    return Object.assign({}, data);
  });
  handle(CH.OFFICE.CONVERT, async (e, { files, target, outDir }) => {
    const soffice = findSoffice();
    const results = [];
    if (!Array.isArray(files) || !files.length) throw new Error('请选择要转换的文件');
    if (typeof outDir !== 'string' || !outDir.trim()) throw new Error('缺少输出目录');
    /* 与 fs:mkdir 同口径：转换输出目录也要过系统保护位置检查（R24-13）。
     * 注意 isProtectedForModify 返回的是对象，不是布尔 —— 直接把它放进
     * `if (...)` 会把「未受保护」也当成真，导致这个功能对所有目录都拒绝。 */
    const outProt = pathGuard.isProtectedForModify(outDir);
    if (outProt.protected || pathGuard.isCriticalPath(outDir)) {
      throw new Error('输出目录受系统保护：' + (outProt.reason || outDir));
    }
    /* target 会拼进输出文件名与 soffice 参数；只允许纯扩展名，
     * 避免 `../../x` 之类借目标名做路径穿越（uniqueTarget 虽有 resolveInside，
     * 也不该把这种值送进外部进程）。 */
    if (typeof target !== 'string' || !/^[a-z0-9]{2,8}$/i.test(target)) {
      throw new Error('目标格式不合法：' + String(target));
    }
    await fsp.mkdir(outDir, { recursive: true });
    if (soffice) {
      for (const f of files) {
        /* 【单条文件路径也要过一遍】files 是渲染层传来的数组，元素类型
         * 与形状没人保证。runCmd 虽然不走 shell，但 soffice 自己会把
         * `--xxx` 开头的参数当成选项解析（例如伪造 `--outdir` 改写输出位置）。
         * 正常 Windows 绝对路径不可能以 `-` 开头，这里拒掉既不改行为，
         * 也堵住「借文件参数注入 soffice 选项」这一条。 */
        if (typeof f !== 'string' || !f.trim()) throw new Error('文件路径不合法：' + String(f));
        if (f.trim().startsWith('-')) throw new Error('文件名不能以短横线开头：' + f);
        // soffice 的输出名由它自己按「源基名.目标扩展名」决定，无法直接指定文件名。
        // 如果直接 --outdir 到用户选的目录，而同名文件已存在，就会静默覆盖
        // （「输出目录留空=源文件目录」时尤其常见：合同.docx 转 pdf 会盖掉已有的合同.pdf）。
        // 做法：先转到任务专属临时目录，再用 uniqueTarget 挪到目标目录。
        const stage = tempNames.uniqTmpDir({ tempDir: app.getPath('temp') });
        try {
          await fsp.mkdir(stage, { recursive: true });
          /* 保留退出码：soffice 转换失败时退出码非零，而 runCmd 默认不抛 */
          const conv = await runCmd(soffice, ['--headless', '--norestore', '--convert-to', target, '--outdir', stage, f], { timeout: 180000 });
          /* 【不要按「源基名.扩展名」猜产出文件名】
           * soffice 的输出名由它自己决定，实测有几种对不上的情况：
           *   · 源名含多个点（合同.v2.docx）—— 我们猜「合同.v2.docx → 合同.v2.pdf」，
           *     多数版本确实如此，但带宏/模板的文档可能改成别的；
           *   · target 大小写、以及 `.docx` → `.docx` 这类同格式转换；
           *   · soffice 已在跑（--headless 会复用同一 user profile）时可能直接返回、
           *     把文件写到**别的** outdir 或干脆没产出。
           * 猜错时 pathExists(produced) 恒 false → 每个文件都报「转换未产出文件」，
           * 而真正转好的文件就躺在 stage 里，被 finally 的 rm(stage) 删掉。
           * 改成：先按预期名找；找不到就在 stage 里找唯一的产出文件（排除源文件本身）。 */
          let produced = path.join(stage, path.basename(f).replace(/\.[^.]+$/, '') + '.' + target);
          if (!(await pathExists(produced))) {
            let cands = [];
            try {
              const names = await fsp.readdir(stage);
              const srcName = path.basename(f).toLowerCase();
              cands = names
                .filter((n) => n.toLowerCase() !== srcName)              // 排除被复制进来的源文件
                .map((n) => path.join(stage, n));
            } catch (e) { cands = []; }
            if (cands.length === 1) produced = cands[0];
            else if (cands.length > 1) {
              // 多个产出：优先挑与 target 扩展名相同的
              const hit = cands.find((c) => path.extname(c).toLowerCase() === '.' + String(target).toLowerCase());
              if (hit) produced = hit;
            }
          }
          if (!(await pathExists(produced))) {
            const tail = (conv.stderr || conv.stdout || '').split(/\r?\n/).filter((l) => l.trim()).slice(-2).join(' ');
            results.push({
              input: f, out: null, ok: false,
              err: '转换未产出文件' + (conv.code ? '（soffice 退出码 ' + conv.code + '）' : '') +
                (tail ? '：' + tail : '（格式可能不支持）'),
            });
            continue;
          }
          const out = await uniqueTarget(outDir, path.basename(produced));
          await fsp.mkdir(path.dirname(out), { recursive: true });
          /* 跨盘同样不能裸 rename（stage 在 %TEMP%，outDir 可能在别的盘） */
          await moveFile(produced, out);
          results.push({ input: f, out, ok: true, err: '' });
        } catch (err) {
          results.push({ input: f, out: null, ok: false, err: fmtErr(err) });
        } finally {
          await fsp.rm(stage, { recursive: true, force: true }).catch(() => {});
        }
      }
      return { engine: 'LibreOffice', results };
    }
    // Office COM 引擎
    for (const f of files) {
      /* COM 分支逐条转换，单个条目的类型错误只记失败不拖垮整批：原来 path.extname(非字符串)
       * 会抛 TypeError 冲出循环，整次 IPC 直接失败，前面已转好的结果也一起丢了。 */
      if (typeof f !== 'string' || !f.trim()) {
        results.push({ input: String(f), out: null, ok: false, err: '文件路径不合法' });
        continue;
      }
      const ext = path.extname(f).toLowerCase();
      const isInPdf = ext === '.pdf';
      const isMsDoc = ['.doc', '.docx', '.rtf', '.txt'].includes(ext);
      const isMsXls = ['.xls', '.xlsx', '.csv'].includes(ext);
      const isMsPpt = ['.ppt', '.pptx'].includes(ext);
      const base = path.basename(f).replace(/\.[^.]+$/, '');
      // 输出名必须唯一：输出目录常常就是源文件目录（「留空=源文件目录」），
      // 而 docx/pdf/rtf/txt 同基名共存很常见。直接写 base+target 会把
      // 已有的同名异扩展文件静默覆盖（例：把合同.pdf 转 docx，覆盖掉原来的合同.docx）。
      let out;
      try { out = await uniqueTarget(outDir, base + '.' + target); }
      catch (e) { results.push({ input: f, out: null, ok: false, err: '输出路径非法：' + fmtErr(e) }); continue; }
      try {
        let script = '';
        const inP = f.replace(/'/g, "''"), outP = out.replace(/'/g, "''");
        if (isInPdf && target === 'docx') {
          script = `$w=New-Object -ComObject Word.Application;$w.Visible=$false;$w.DisplayAlerts=0;try{$d=$w.Documents.Open('${inP}',$false,$true);$d.SaveAs2('${outP}',16);$d.Close($false);[Console]::WriteLine('OK')}finally{$w.Quit()}`;
        } else if (isMsDoc && target === 'pdf') {
          script = `$w=New-Object -ComObject Word.Application;$w.Visible=$false;$w.DisplayAlerts=0;try{$d=$w.Documents.Open('${inP}',$false,$true);$d.SaveAs2('${outP}',17);$d.Close($false);[Console]::WriteLine('OK')}finally{$w.Quit()}`;
        } else if (isMsXls && target === 'pdf') {
          script = `$e=New-Object -ComObject Excel.Application;$e.Visible=$false;$e.DisplayAlerts=$false;try{$b=$e.Workbooks.Open('${inP}',0,$true);$b.ExportAsFixedFormat(0,'${outP}');$b.Close($false);[Console]::WriteLine('OK')}finally{$e.Quit()}`;
        } else if (isMsPpt && target === 'pdf') {
          script = `$p=New-Object -ComObject PowerPoint.Application;try{$pres=$p.Presentations.Open('${inP}',$true,$false,$false);$pres.SaveAs('${outP}',32);$pres.Close();[Console]::WriteLine('OK')}finally{$p.Quit()}`;
        } else {
          results.push({ input: f, out: null, ok: false, err: `COM 引擎不支持 ${ext} → ${target}（安装 LibreOffice 可支持更多格式）` });
          continue;
        }
        const r = await ps(script, 180000);
        const ok = await pathExists(out);
        if (!ok) {
          /* uniqueTarget 保证 out 是本次新建的目标；COM 失败时可能已落下一份
           * 半截文件（密码保护/进程被杀/磁盘满）。不清理的话用户看到“失败”，
           * 目录里却多了一个打不开的同名产物。 */
          await fsp.rm(out, { force: true }).catch(() => {});
        }
        results.push({ input: f, out: ok ? out : null, ok, err: ok ? '' : (r.stdout + r.stderr).slice(-200) || '转换失败（文件可能受密码保护）' });
      } catch (err) {
        /* ps() 本身也可能超时/抛异常（COM 卡死、Office 弹窗被策略拦下），
         * 此时上面那条「产出不存在 → 清理」根本执行不到。这里同样按
         * uniqueTarget 的保证清掉本次新建的目标，避免失败后目录里留下
         * 一个打不开的半截同名文件。 */
        try { await fsp.rm(out, { force: true }); } catch (e2) {}
        results.push({ input: f, out: null, ok: false, err: String((err && err.message) || '').includes('Cannot create') || /0x80040154/.test(String((err && err.message) || '')) ? '未检测到 Microsoft Office，请安装 Office 或 LibreOffice' : fmtErr(err) });
      }
    }
    return { engine: 'Office COM', results };
  });

  return {};
};
