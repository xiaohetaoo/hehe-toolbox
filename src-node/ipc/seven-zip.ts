/* 7z 域：加密压缩 / 分卷 / 解压（7za 内置，缺失时用系统 7-Zip）。
 *
 * 【为什么自己带 7za 而不是依赖系统 7-Zip】
 * 用户机器上装没装 7-Zip 完全随机。依赖它等于「功能在别人机器上时灵时不灵」，
 * 而用户会认为是这个应用坏了。所以内置一份 7za.exe。
 * 但内置的版本可能较旧，某些新格式解不了 —— 这时优先用系统装的 7-Zip，
 * 它更新、支持更多格式。顺序是：系统 7-Zip > 内置 7za。
 *
 * 【密码为什么要单独转义】7z 的 -p 参数在命令行上传密码，
 * 密码里含空格或引号时会被 shell 拆开 —— 那是"密码对但解不开"的经典原因。
 *
 * 【拆分纪律】与已拆的 sys-info / exec-process / net-lan 等一致：
 * · 整段照抄，只做机械替换（外部能力通过 ctx 注入）
 * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里
 * · 被其他域共用的实现由本模块反向导出：sevenPwdArg / findSevenFull / sevenZa
 */

const path = require('path') as typeof import('path');
const fs = require('fs') as typeof import('fs');
const fsp = require('fs/promises') as typeof import('fs/promises');
interface ChannelsLike { SEVEN: { STATUS: string; COMPRESS: string; EXTRACT: string; LIST: string } }
const CH = require('../lib/channels').CHANNELS as ChannelsLike;
interface GuardEntry { name: string; isDir?: boolean; isFile?: boolean; isSymlink?: boolean; size?: number }
interface ListedEntry { name: string; isDir?: boolean; size: number }
interface Listed { entries: ListedEntry[]; totalBytes: number }
interface Verdict { ok: boolean; entries: GuardEntry[] }
interface PathGuardLike {
  checkOverwritable(p: string): { code: string; reason: string } | null | undefined;
  err(code: string, reason: string): Error;
  isProtectedForModify(p: string): { protected?: boolean; reason?: string };
  ensureDirectoryInsideTracked(target: string, rel: string, created: string[]): Promise<string>;
  resolveTarget?(root: string, rel: string): string;
}
const pathGuard = require('../lib/path-guard') as PathGuardLike;
const archiveProcess = require('../lib/archive-process') as {
  extractLimited(bin: string, args: string[], opts: { root: string; timeout?: number; pollMs?: number; limits?: Record<string, unknown>; spawnImpl?: unknown }): Promise<CmdResult>;
};
const fsOps = require('../lib/fs-ops') as { placeUnique(src: string, parentAbs: string, name: string): Promise<string> };
const tempNames = require('../lib/temp-names') as { sevenStagingDir(outDir: string): string };
const { withFlow } = require('../lib/flow-state') as { withFlow: (name: string, fn: (flow: { dispatch: (event: string) => { ok: boolean }; can: (event: string) => boolean }) => Promise<{ outDir: string; entries: number }>) => Promise<{ outDir: string; entries: number }> };
const archiveGuard = require('../lib/archive-guard') as {
  inspectEntries(entries: GuardEntry[]): Verdict;
  inspectSevenListing(stdout: string, archiveSize: number): Listed;
  resolveTarget(staging: string, name: string): string;
};

interface CmdResult { code?: number; stdout: string; stderr?: string }
interface CodedError extends Error { code?: unknown }
interface RunSevenOpts { password?: unknown; timeout?: number; outputDir?: string }
interface SevenRow { path: string; size: number; attr: string }
interface SevenDeps {
  handle: <A extends unknown[]>(channel: string, fn: (e: unknown, ...args: A) => unknown) => unknown;
  runCmd: (bin: string, args: string[], opts?: { timeout?: number; allowNonZero?: boolean }) => Promise<CmdResult>;
}

/**
 * 【只注入这两项】7z 相关的其余能力（archive-process / archive-guard /
 * temp-names / fs-ops / path-guard）都是 lib 下的纯逻辑模块，模块内直接
 * require。注入只用于「主进程才有」的东西：handle（门禁包装）与 runCmd
 * （统一的子进程封装）。
 */
export = function register(ctx: SevenDeps) {
  const {
    handle, runCmd,
  } = ctx;

  /* ================= IPC: 7z 压缩包（7za / 系统 7-Zip） ================= */
  const sevenZa: string | null = (() => {
    try { return (require('7zip-bin') as { path7za?: string }).path7za || null; } catch (e) { return null; }
  })();
  // 7z 会按引号解析参数：密码里的 " 必须双写，否则整条命令被截断
  // （实测密码含一个 " 时报 "Cannot find archive name"）
  function sevenPwdArg(password: unknown): string {
    if (!password) return '-p'; // 裸 -p 阻止交互式等待输入
    return '-p' + String(password).replace(/"/g, '""');
  }
  function findSevenFull(): string | null {
    for (const c of ['C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe']) {
      try { if (fs.existsSync(c)) return c; } catch (e) {}
    }
    return null;
  }

  /* ---------- 归档子进程沙箱 ----------
   * 借鉴 YourCatFileAssistant 的归档设计，但受引擎能力限制做了取舍：
   *
   * 1) 密码无法完全离开命令行 —— 7za/7z 只提供 `-p{Password}`，
   *    没有 `--password-file`，也不读 stdin 取密码
   *    （已用 `7za -h` 确认：只有 -p 与 -si，-si 是"从 stdin 读数据"不是读密码）。
   *    所以现实可做的三件事：
   *      · 密码只出现在英文参数位，绝不写日志、不进设置、不进临时文件内容；
   *      · 参数里做引号双写转义，避免被截断成注入；
   *      · 任务结束立即释放引用，不做任何持久化。
   * 2) 子进程加超时（runCmd 的 timeout）与取消后强杀兜底，
   *    避免 7z 卡在坏包或超大包上不退。
   * 3) 解压结果先落到任务专属子目录，全部成功后再合并到目标目录，
   *    避免"解了一半失败"留下半成品（见 seven:extract）。
   */
  const ARCHIVE_JOB_LIMITS = {
    cancelGraceMs: 5000 // 取消后 5 秒仍未退出则强杀
  };
  void ARCHIVE_JOB_LIMITS;

  /* 统一的归档调用入口：集中处理密码参数与超时，避免各处重复且不一致。 */
  /* 【密码脱敏抽成单独函数，因为不止 runSeven 一条路】
   * execFile / spawn 失败时 err.message 是**完整命令行**，里面有 -p<密码> 明文。
   * 这个 err 会被 handle() 包装成 {ok:false,error} 返回渲染层，渲染层再 toast
   * 出去 —— 等于把用户密码弹在屏幕上（还会进日志）。
   * runSeven 里有脱敏，但 COMPRESS 是直接 runCmd 的（它不需要 extractLimited
   * 的沙箱），超时/进程被杀时同样会抛含命令行的错误，之前没有抹。 */
  function scrubPwd(err: unknown, password: unknown): string {
    const er = err as { message?: unknown } | null;
    const msg = String((er && er.message) || err || '');
    if (!password) return msg;
    return msg.split(String(password)).join('***').split(sevenPwdArg(password)).join('-p***');
  }
  async function runSeven(bin: string, args: string[], opts: RunSevenOpts = {}): Promise<CmdResult> {
    const { password, timeout = 600000 } = opts;
    const realArgs = args.slice();
    // Password switches must precede `--`, which ends 7z switch parsing.
    const stopSwitches = realArgs.indexOf('--');
    realArgs.splice(stopSwitches < 0 ? realArgs.length : stopSwitches, 0, password ? sevenPwdArg(password) : '-p');
    try {
      if (opts.outputDir) {
        return await archiveProcess.extractLimited(bin, realArgs, { root: opts.outputDir, timeout });
      }
      /* allowNonZero：runSeven 的两个调用方（解压、读目录）都按 r.code 分支并
       * 拼出带 7z 原话的错误；默认 reject 会让那些分支变成死代码。 */
      return await runCmd(bin, realArgs, { timeout, allowNonZero: true });
    } catch (err) {
      /* 进程管理器里也能看到命令行，这点无法完全消除（7za 只支持 -p 传参），
       * 但至少不能让它回显到 UI。 */
      const code = ((err as CodedError) && (err as CodedError).code) || 'SEVEN_FAILED';
      throw Object.assign(new Error(scrubPwd(err, password) || '7z 操作失败'), { code });
    }
  }
  function requireSevenBin(): string {
    const bin = findSevenFull() || sevenZa;
    if (!bin) throw new Error('未找到 7z 引擎');
    return bin;
  }
  function sevenLastLines(text: string | undefined): string {
    return (text || '').split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ');
  }
  function validateCompressTarget(files: unknown, out: unknown): void {
    if (!Array.isArray(files) || !files.length) throw new Error('请选择要压缩的文件');
    if (!files.every((f) => typeof f === 'string' && f.trim())) throw new Error('压缩文件列表里有非法项');
    if (typeof out !== 'string' || !out.trim()) throw new Error('缺少输出路径');
  }
  function buildCompressArgs(files: string[], out: string, password: unknown, split: boolean, volume: number): string[] {
    const args = ['a', '-y', '-bd'];
    if (password) args.push(sevenPwdArg(password), '-mhe=on');
    if (split) args.push('-v' + Math.max(1, Math.floor(volume)) + 'm');
    args.push(out, ...files);
    return args;
  }
  function volumeParts(out: string): Promise<string[]> {
    const dir = path.dirname(out), base = path.basename(out);
    const re = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.\\d{3,}$', 'i');
    return fsp.readdir(dir).then((names) => names.filter((n) => re.test(n)).map((n) => path.join(dir, n))).catch(() => []);
  }
  async function removeFailedCompressOutputs(out: string, split: boolean): Promise<void> {
    const targets: string[] = [];
    if (fs.existsSync(out)) targets.push(out);
    if (split) for (const p of await volumeParts(out)) targets.push(p);
    for (const p of targets) { try { await fsp.rm(p, { force: true }); } catch (e) {} }
  }
  async function compressResult(out: string, split: boolean): Promise<{ out: string; size: number }> {
    const first = split ? out + '.001' : out;
    let size = 0; try { size = (await fsp.stat(first)).size; } catch (e) {}
    return { out: first, size };
  }
  function parseSevenList(stdout: string): SevenRow[] {
    const rows: SevenRow[] = [];
    let cur: SevenRow | null = null;
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.match(/^(Path|Size|Attributes) = (.*)$/);
      if (!m) continue;
      if (m[1] === 'Path') { if (cur) rows.push(cur); cur = { path: m[2], size: 0, attr: '' }; }
      else if (cur && m[1] === 'Size') cur.size = Number(m[2]) || 0;
      else if (cur && m[1] === 'Attributes') cur.attr = m[2];
    }
    if (cur) rows.push(cur);
    return rows;
  }

  /* 递归扫描一个目录，产出 archive-guard 需要的条目清单（相对名 + 是否目录 + 大小）。
   * 用于解压后复查：即使引擎自己解出来了，也可能带着穿越名/设备名。 */
  async function scanDirForGuard(root: string, relBase = ''): Promise<GuardEntry[]> {
    const out: GuardEntry[] = [];
    let items;
    try { items = await fsp.readdir(path.join(root, relBase), { withFileTypes: true }); } catch (e) { return out; }
    for (const it of items) {
      const rel = relBase ? relBase + '/' + it.name : it.name;
      /* 先判链接再判目录：Windows 上 junction 的 Dirent 也可能带目录属性，
       * 若先递归会顺着链接扫到 staging 之外，把外部文件带进条目清单。 */
      if (it.isSymbolicLink()) {
        out.push({ name: rel, isFile: false, isSymlink: true });
      } else if (it.isDirectory()) {
        out.push({ name: rel, isDir: true, size: 0 });
        out.push(...await scanDirForGuard(root, rel));
      } else {
        let size = 0;
        try { size = (await fsp.stat(path.join(root, relBase, it.name))).size; } catch (e) {}
        out.push({ name: rel, isDir: false, size });
      }
    }
    return out;
  }

  function isUnsetVolume(volumeMB: unknown, volume: number): boolean {
    return volumeMB == null || volumeMB === '' || volume === 0;
  }
  function parseVolumeMode(volumeMB: unknown): { split: boolean; volume: number } {
    const volume = Number(volumeMB);
    const hasVolume = !isUnsetVolume(volumeMB, volume);
    if (hasVolume && (!Number.isFinite(volume) || volume < 0)) throw new Error('分卷大小无效：' + String(volumeMB));
    return { split: hasVolume && volume > 0, volume };
  }
  async function assertNoExistingVolumes(out: string): Promise<void> {
    const oldParts = await volumeParts(out);
    if (oldParts.length) throw new Error('分卷文件已存在，为避免覆盖已拒绝：' + oldParts[0]);
  }

  /* 生成不覆盖的目标路径（定义在文件上部，此处不再重复） */

  handle(CH.SEVEN.STATUS, () => ({ za: sevenZa, full: findSevenFull() }));
  handle(CH.SEVEN.COMPRESS, async (e, { files, out, password, volumeMB }: { files: string[]; out: string; password?: unknown; volumeMB?: unknown }) => {
    const bin = requireSevenBin();
    validateCompressTarget(files, out);
    if (!/\.7z$/i.test(out)) out += '.7z';
    /* 7z 的 `a` 对已存在的归档是「追加/更新」而不是新建。用户输入同名路径时
     * 旧实现会把新内容并进旧包，看起来像成功。UI 会先取 unique-path，这里再挡一层。 */
    if (fs.existsSync(out)) throw new Error('输出文件已存在，为避免覆盖已拒绝：' + out);
    const badOut = pathGuard.checkOverwritable(out);
    if (badOut) throw pathGuard.err(badOut.code, badOut.reason);
    const { split, volume } = parseVolumeMode(volumeMB);
    if (split) await assertNoExistingVolumes(out);
    const args = buildCompressArgs(files, out, password, split, volume);
    let r: CmdResult;
    try {
      r = await runCmd(bin, args, { timeout: 600000, allowNonZero: true });
    } catch (err) {
      await removeFailedCompressOutputs(out, split);
      /* 超时/进程被杀时 err.message 是完整命令行，必须走 scrubPwd；code 也要带走 */
      const code = ((err as CodedError) && (err as CodedError).code) || 'SEVEN_COMPRESS_FAILED';
      throw Object.assign(new Error(scrubPwd(err, password) || '压缩失败'), { code });
    }
    if (r.code !== 0) {
      await removeFailedCompressOutputs(out, split);
      throw new Error('压缩失败：' + sevenLastLines(r.stderr || r.stdout));
    }
    return compressResult(out, split);
  });
  handle(CH.SEVEN.EXTRACT, async (e, opts: { archive?: string; password?: unknown; outDir?: string; uniqueOutDir?: boolean } | undefined) => {
    return withFlow('archive-extract', async (flow) => {
    flow.dispatch('validate');
    const { archive, password } = opts || {};
    let outDir = resolveOutDir(opts && opts.outDir);
    if (typeof outDir !== 'string' || !outDir.trim()) throw new Error('解压目标目录不能为空');
    const outProtected = pathGuard.isProtectedForModify(outDir);
    if (outProtected.protected) throw pathGuard.err('PROTECTED_TARGET', '拒绝解压到受保护位置：' + outProtected.reason);
    /* 以下辅助都定义在本 handler 内部：测试会把本段源码单独抽出来执行，
     * 所以不能引用 register 作用域里的函数（scanDirForGuard 由测试注入）。 */
    function resolveOutDir(raw: string | undefined): string | undefined {
      if (!(opts && opts.uniqueOutDir)) return raw;
      /* 超级拖拽的「解压到旁边文件夹」默认不覆盖、也不把新内容混进
       * 用户已有的同名目录：存在就依次找 name (1)、name (2)。旧调用方
       * 不传这个标志，行为保持不变。 */
      const base = raw as string;
      let cur = base;
      let found = !fs.existsSync(cur);
      for (let i = 1; i <= 100 && !found; i++) {
        cur = base + ' (' + i + ')';
        found = !fs.existsSync(cur);
      }
      if (!found) throw new Error('无法为解压目录找到不重名的位置：' + base);
      return cur;
    }
    async function verifyExtracted(staging: string, declared: Listed): Promise<Verdict> {
      // 预检：解出来的条目也要过一遍安全判定（防 7z 里藏的穿越/设备名条目）
      const scanned = await scanDirForGuard(staging);
      const verdict = archiveGuard.inspectEntries(scanned);
      const declaredFiles = new Map(declared.entries.filter(entry => !entry.isDir).map(entry => [entry.name.replace(/\\/g, '/'), entry.size]));
      const actualFiles = verdict.entries.filter(entry => !entry.isDir);
      if (actualFiles.length !== declaredFiles.size || actualFiles.some(entry => declaredFiles.get(entry.name) !== entry.size)) {
        throw new Error('解压后的文件清单或大小与预检不一致，已拒绝提交');
      }
      // 同 1314 行：inspectEntries 只 return ok:true 或 throw，此处为防御性死代码
      if (!verdict.ok) throw new Error('解压内容预检未通过');
      return verdict;
    }
    async function placeExtractEntries(entries: GuardEntry[], staging: string, targetDir: string, createdDirs: string[], movedTo: string[]): Promise<number> {
      /* 目录条目与文件条目必须路由到同一个父目录：
         若目录 sub/ 因冲突改名为 sub(1)/，而文件 sub/b.txt 仍写进原来的 sub/，
         归档内容就会混进用户已有目录（zip:extract 那边踩过同样的坑）。
         所以：目录条目一律不改名（已存在就复用），只有文件冲突才编号。 */
      const dirFor = async (rel: string): Promise<string> => {
        return pathGuard.ensureDirectoryInsideTracked(targetDir, rel, createdDirs);
      };
      let moved = 0;
      for (const ent of entries) {
        const src = archiveGuard.resolveTarget(staging, ent.name);
        if (ent.isDir) { await dirFor(ent.name); continue; }
        const parentRel = path.dirname(ent.name);
        const parentAbs = await dirFor(parentRel || '.');
        /* 只有文件需要唯一化；目录层已确定，文件落进对应目录。
         * 【必须走排他占位】原来的 uniqueTarget + fsp.rename 是
         * 「先查存在、再改名」，而 Windows 的 rename 会覆盖已存在的目标：
         * 两步之间出现的同名文件被静默覆盖，回滚还会把覆盖后的内容搬走。
         * fsOps.placeUnique 用 open('wx') 先占名字，只可能覆盖自己刚建的空文件。 */
        const dst = await fsOps.placeUnique(src, parentAbs, path.basename(ent.name));
        movedTo.push(dst);
        moved++;
      }
      return moved;
    }
    async function rollbackExtract(staging: string, movedTo: string[], createdDirs: string[]): Promise<void> {
      /* 合并阶段失败：把已经搬出去的条目**搬回 staging**，让 outDir 不留半成品。
       * 【为什么是「搬回」而不是「删掉」】
       * 原实现直接 fsp.rm(dst)。dst 是 uniqueTarget 生成的新名字，正常情况下
       * 删掉它就是删掉我们刚解出来的那份，没问题。但「正常情况下」这个前提
       * 一旦不成立（uniqueTarget 的存在性判断因权限/瞬时错误返回了「不存在」，
       * 而文件其实在），rm 删掉的就是**用户原有的文件** —— 解压失败不但没保护
       * 现场，反而毁数据。搬回 staging 则两种情形都安全：是我们的就还给 staging
       * 由 finally 清掉，是用户的就物归原位（改名回去，内容不动）。
       * 失败也只影响这一次清理，不影响已经抛出去的原始错误。 */
      for (const dst of movedTo.reverse()) {
        try {
          const back = path.join(staging, path.basename(dst));
          await fsp.rename(dst, back);
        } catch (e) {
          /* 搬不回去（被占用）就保持原样：宁可多留一份，也不误删。 */
        }
      }
      /* 本次为合并新建的空目录（含 outDir 本身如果原本不存在）也要回收；
       * 只 rmdir 空目录，非空说明有并发写入/搬回失败的内容，保留。
       * 先清 staging，否则 outDir 里还压着 staging，rmdir(outDir) 必然 ENOTEMPTY。 */
      try { await fsp.rm(staging, { recursive: true, force: true }); } catch (e) {}
      for (let i = createdDirs.length - 1; i >= 0; i--) {
        try { await fsp.rmdir(createdDirs[i]); } catch (e) {}
      }
    }
    const bin = findSevenFull() || sevenZa || (() => { throw new Error('未找到 7z 引擎'); })();
    const archivePath = archive as string;
    const listing = await runSeven(bin, ['l', '-slt', '-ba', '-sccUTF-8', '--', archivePath], { password });
    if (listing.code !== 0) throw new Error('无法读取压缩包目录：' + (listing.stderr || listing.stdout));
    const declared = archiveGuard.inspectSevenListing(listing.stdout as string, (await fsp.stat(archivePath)).size);
    const outDirExisted = fs.existsSync(outDir);
    await fsp.mkdir(outDir, { recursive: true });
    /* 新建的 outDir 从 mkdir 成功那一刻就记入回滚清单；若等到校验/合并前才 push，
     * 中途失败会留下空目录。 */
    const createdDirs: string[] = outDirExisted ? [] : [path.resolve(outDir)];

    /* 先解到任务专属临时目录，全部成功后再合并到 outDir。
       原实现直接 -o<outDir>：中途出错（缺卷、CRC 错、磁盘满）会在目标目录
       留下半截文件，用户无法分辨哪些是完整的。
       这样失败时只需删掉自己的临时目录，目标目录一个字节都不会被污染。

       重要：staging 必须与 outDir **同卷**。原先放在 %TEMP%（通常 C:），
       而用户常把压缩包解到 D:/E: 盘，此时 fsp.rename 会抛 EXDEV（跨设备链接不允许），
       等于「解压到非 C 盘」100% 失败。放在 outDir 下的隐藏目录即可同卷。 */
    const staging = tempNames.sevenStagingDir(outDir);
    const movedTo: string[] = [];   // 已搬到 outDir 的目标路径，用于失败回滚
    try {
      await fsp.mkdir(staging, { recursive: true });
      flow.dispatch('extract');
      const args = ['x', '-y', '-bd', '-o' + staging, archivePath];
      const r = await runSeven(bin, args, { password, outputDir: staging });
      if (r.code !== 0) throw new Error('解压失败：' + (r.stderr || r.stdout).split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' '));
      flow.dispatch('verify');
      const verdict = await verifyExtracted(staging, declared);
      const moved = await placeExtractEntries(verdict.entries, staging, outDir, createdDirs, movedTo);
      flow.dispatch('complete');
      return { outDir, entries: moved };
    } catch (err) {
      await rollbackExtract(staging, movedTo, createdDirs);
      throw err;
    } finally {
      try { await fsp.rm(staging, { recursive: true, force: true }); } catch (err) {}
    }
    });
  });

  /* 【反向导出】被其他域共用的实现。复制一份会让两处实现分叉，
   * 所以由本模块导出、main.js 解构取用 —— 与 fs-ops 导出 writeFileAtomic 同理。 */
  /* ================= IPC: 7z 压缩包内容预览 ================= */
  handle(CH.SEVEN.LIST, async (e, { archive, password }: { archive: string; password?: unknown }) => {
    const bin = requireSevenBin();
    const args = ['l', '-bd', '-slt'];
    args.push(sevenPwdArg(password));
    args.push(archive);
    const r = await runCmd(bin, args, { timeout: 60000, allowNonZero: true });
    if (r.code !== 0) throw new Error('读取压缩包失败：' + sevenLastLines(r.stderr || r.stdout));
    const rows = parseSevenList(r.stdout || '');
    return { entries: rows.filter(x => x.path), total: rows.length };
  });

  return { sevenPwdArg, findSevenFull, sevenZa };
};