/* 全局文件搜索域：NTFS USN 索引 / es.exe（Everything 命令行）/ 快速扫描三引擎。
 *
 * 【为什么要三引擎】NTFS 索引最快但要管理员且只在 NTFS 卷上可用；es.exe 需要用户装过 Everything；快速扫描兜底但慢。三者互补，缺一个就会在某些机器上"搜不到东西"，而用户会以为是坏了。
 *
 * 【拆分纪律】与已拆的 sys-info / exec-process / net-lan 等一致：
 * · 整段照抄，只做机械替换（外部能力通过 ctx 注入）
 * · handle 必须用注入的那个 —— CAP_GATED_CHANNELS 门禁只在 main.js 的包装层里
 */

import fs = require('fs');
import path = require('path');
import fsp = require('fs/promises');
import type { Dirent } from 'fs';

type ChildProcLike = {
  pid?: number;
  stdout: { on(event: 'data', cb: (d: Buffer) => void): unknown };
  stderr: { on(event: 'data', cb: (d: Buffer) => void): unknown };
  on(event: 'error', cb: (err: unknown) => void): unknown;
  on(event: 'exit', cb: (code: number | null) => void): unknown;
};
const { spawn } = require('child_process') as {
  spawn(cmd: string, args: string[], opts: { windowsHide: boolean }): ChildProcLike;
};
interface ChannelsLike { SEARCH: { ENV: string; INDEX_STATUS: string; FREE: string; BUILD: string; QUERY: string; ES: string; QUICK: string } }
const CH = require('../lib/channels').CHANNELS as ChannelsLike;
const { makeCached } = require('../lib/query-cache') as {
  makeCached: <T>(fn: () => Promise<T>, opts: { ttlMs: number; name: string }) => { get(force?: boolean): Promise<T> };
};
const { psExe } = require('../lib/ps-path') as { psExe(): string };

interface CmdResult { code?: number; stdout?: string; stderr?: string }
interface IndexRecord { map: Map<number, [number, string, boolean]>; builtAt: number; count: number }
interface VolumeInfo { drive: string; label: string; size: number; free: number }
interface QueryRow { frn?: number; drive?: string; name: string; dir: boolean; path?: string; size?: number; mtime?: number }
interface EsRow { path: string; name: string; dir: boolean; size: number; mtime: number }
interface FileSearchDeps {
  handle: <A extends unknown[]>(channel: string, fn: (e: unknown, ...args: A) => unknown) => void;
  send: (event: string, data?: unknown) => void;
  runCmd: (cmd: string, args: string[], opts?: { timeout?: number; allowNonZero?: boolean; encoding?: string }) => Promise<CmdResult>;
  ps: (script: string, timeout?: number) => Promise<{ stdout: string; stderr?: string }>;
  spawnDetached: (cmd: string, args: string[]) => unknown;
  jobs: { set(id: string, job: { cancel: () => void }): unknown; delete(id: string): unknown };
  jobSeqRef: { inc(): number };
  setLatestCancelable: (fn: () => void) => unknown;
}

export = function register(ctx: FileSearchDeps) {
  const {
    handle, send, runCmd, ps, spawnDetached, jobs, jobSeqRef, setLatestCancelable,
  } = ctx;

  /* ================= IPC: 全局文件搜索（NTFS USN 索引 / es.exe / 快速扫描） ================= */
  const searchIndexes = new Map<string, IndexRecord>(); // 'C:' -> { map: Map(frn -> [parentFrn, name, isDir]), builtAt, count }
  function searchResolvePath(drive: string, frn: number): string {
    const idx = searchIndexes.get(drive);
    if (!idx || frn === 5) return drive + '\\';
    const parts: string[] = [];
    let cur = frn, guard = 0;
    while (cur !== 5 && guard++ < 256) {
      const rec = idx.map.get(cur);
      if (!rec) { parts.push('(已删除)'); break; }
      parts.push(rec[1]);
      cur = rec[0];
    }
    parts.reverse();
    return drive + '\\' + parts.join('\\');
  }
  function findEsExe(): string | null {
    const esDirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']];
    for (const d of esDirs) {
      if (!d) continue;
      const c = path.join(d, 'Everything', 'es.exe');
      try { if (fs.existsSync(c)) return c; } catch (err) { /* 忽略探测失败 */ }
    }
    return null;
  }
  async function findEsExeAsync(): Promise<string | null> {
    let p = findEsExe();
    if (p) return p;
    try {
      const r = await runCmd('where', ['es'], { timeout: 5000, allowNonZero: true });
      const hit = (r.stdout || '').split(/\r?\n/).find(l => l.trim().toLowerCase().endsWith('es.exe'));
      if (hit) p = hit.trim();
    } catch (e) { /* where 不存在时忽略 */ }
    return p;
  }
  /* 【慢查询加缓存】实测单次 search:env 在本机要数秒，
   * 而它只是只读查询、结果变化慢。缓存 60 秒，
   * 并发调用会合并成一次。渲染层传 { force: true } 可绕过（刷新按钮）。 */
  const cSearchEnv = makeCached(async () => {
    const admin = await (async () => { try { return (await runCmd('net', ['session'], { timeout: 6000 })).code === 0; } catch (e) { return false; } })();
    const es = await findEsExeAsync();
    const volumes: VolumeInfo[] = [];
    try {
      const r = await ps(`@(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3") | Select-Object DeviceID,VolumeName,Size,FreeSpace | ConvertTo-Json -Compress`, 15000);
      let arr: unknown = JSON.parse(r.stdout || '[]');
      if (!Array.isArray(arr)) arr = [arr];
      for (const d of arr as Array<{ DeviceID: string; VolumeName?: string; Size?: unknown; FreeSpace?: unknown }>) volumes.push({ drive: d.DeviceID, label: d.VolumeName || '', size: Number(d.Size) || 0, free: Number(d.FreeSpace) || 0 });
    } catch (err) { /* 卷枚举失败时返回空列表 */ }
    return { admin, es, volumes };
  }, { ttlMs: 60000, name: 'search:env' });
  handle(CH.SEARCH.ENV, (e, p?: { force?: unknown }) => cSearchEnv.get(!!(p && p.force)));
  handle(CH.SEARCH.INDEX_STATUS, () => {
    const out: Record<string, { count: number; builtAt: number }> = {};
    for (const [drive, idx] of searchIndexes) out[drive] = { count: idx.count, builtAt: idx.builtAt };
    return out;
  });
  handle(CH.SEARCH.FREE, () => { searchIndexes.clear(); return true; });
  handle(CH.SEARCH.BUILD, async (e, driveLetter: unknown) => {
    const drive = String(driveLetter || '').toUpperCase();
    if (!/^[A-Z]:$/.test(drive)) throw new Error('无效的盘符');
    const id = 'usn' + (jobSeqRef.inc());
    const proc = spawn(psExe(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; ` +
      `$src = @'
  using System;
  using System.Runtime.InteropServices;
  using System.Text;
  namespace HeheUsn {
    public class Enumerator {
      [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
      static extern IntPtr CreateFileW(string lpFileName, uint dwDesiredAccess, uint dwShareMode, IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);
      [DllImport("kernel32.dll", SetLastError = true)]
      static extern bool DeviceIoControl(IntPtr hDevice, uint dwIoControlCode, IntPtr lpInBuffer, uint nInBufferSize, IntPtr lpOutBuffer, uint nOutBufferSize, out uint lpBytesReturned, IntPtr lpOverlapped);
      [DllImport("kernel32.dll")]
      static extern bool CloseHandle(IntPtr hObject);
      public static void Run(string driveRoot) {
        IntPtr h = CreateFileW("\\\\\\\\.\\\\" + driveRoot, 0x80000000u, 3u, IntPtr.Zero, 3u, 0x02000000u, IntPtr.Zero);
        if (h == (IntPtr)(-1)) { Console.Out.WriteLine("E\\t" + Marshal.GetLastWin32Error()); return; }
        byte[] inData = new byte[24]; // MFT_ENUM_DATA_V0：StartFileNumber(8) + LowUsn(8) + HighUsn(8)
        inData[16] = 0xFF; inData[17] = 0xFF; inData[18] = 0xFF; inData[19] = 0xFF;
        inData[20] = 0xFF; inData[21] = 0xFF; inData[22] = 0xFF; inData[23] = 0xFF; // HighUsn = MAXIMUM
        GCHandle pin = GCHandle.Alloc(inData, GCHandleType.Pinned);
        byte[] outBuf = new byte[0x10000];
        GCHandle pout = GCHandle.Alloc(outBuf, GCHandleType.Pinned);
        long count = 0; int lastP = 0;
        try {
          while (true) {
            uint ret;
            bool ok = DeviceIoControl(h, 0x900B3u, pin.AddrOfPinnedObject(), 24u, pout.AddrOfPinnedObject(), (uint)outBuf.Length, out ret, IntPtr.Zero);
            if (!ok) { int err = Marshal.GetLastWin32Error(); if (err == 38 || err == 0) break; Console.Out.WriteLine("E\\t" + err); break; }
            if (ret == 0) break;
            if (ret > 8) {
              int off = 8; // 输出前 8 字节是下一次查询的起始 USN
              while (off + 60 <= ret) {
                uint recLen = BitConverter.ToUInt32(outBuf, off);
                if (recLen < 60 || off + (int)recLen > ret) break;
                long frn = BitConverter.ToInt64(outBuf, off + 8);
                long parent = BitConverter.ToInt64(outBuf, off + 16);
                // USN_RECORD_V2（winioctl.h）：RecLen+0 Major+4 Minor+6 FRN+8 ParentFRN+16 Usn+24
                // TimeStamp+32 Reason+40 SourceInfo+44 SecurityId+48 FileAttributes+52 FileNameLength+56 FileNameOffset+58 FileName+60
                uint attr = BitConverter.ToUInt32(outBuf, off + 52);
                int nameLen = BitConverter.ToUInt16(outBuf, off + 56);
                int nameOff = BitConverter.ToUInt16(outBuf, off + 58);
                if (nameLen > 0 && off + nameOff + nameLen <= off + (int)recLen) {
                  string name = Encoding.Unicode.GetString(outBuf, off + nameOff, nameLen).TrimEnd('\\0');
                  Console.Out.Write("F\\t" + frn + "\\t" + parent + "\\t" + attr + "\\t");
                  Console.Out.WriteLine(name);
                  count++;
                }
                off += (int)recLen;
              }
            }
            Buffer.BlockCopy(outBuf, 0, inData, 0, 8);
            int pct = (int)(count / 100000);
            if (pct > lastP) { lastP = pct; Console.Out.WriteLine("P\\t" + count); }
          }
          Console.Out.WriteLine("D\\t" + count);
        } finally { pin.Free(); pout.Free(); CloseHandle(h); }
      }
    }
  }
  '@
  Add-Type -TypeDefinition $src
  [HeheUsn.Enumerator]::Run('${drive}')`], { windowsHide: true });
    /* 【在 spawn 的同一个同步块里就挂上 error 监听】 */
    proc.on('error', () => {});
    const kill = (): void => { try { spawnDetached('taskkill', ['/pid', String(proc.pid), '/t', '/f']); } catch (err) { /* 进程已退出 */ } };
    jobs.set(id, { cancel: kill });
    setLatestCancelable(kill);
    const map = new Map<number, [number, string, boolean]>();
    let count = 0, errMsg: number | null = null, lastEmit = 0;
    try {
    await new Promise<void>((resolve, reject) => {
      let out = '', errOut = '';
      const handleLine = (line: string): void => {
        if (!line) return;
        const tag = line[0];
        if (tag === 'F') {
          const i1 = line.indexOf('\t', 2), i2 = line.indexOf('\t', i1 + 1), i3 = line.indexOf('\t', i2 + 1);
          if (i1 < 0 || i2 < 0 || i3 < 0) return;
          const frn = Number(line.slice(2, i1)), parent = Number(line.slice(i1 + 1, i2));
          const attr = Number(line.slice(i2 + 1, i3)), name = line.slice(i3 + 1);
          if (name && name !== '.' && name !== '..' && Number.isFinite(frn)) { map.set(frn, [parent, name, !!(attr & 0x10)]); count++; }
        } else if (tag === 'P') {
          const now = Date.now();
          if (now - lastEmit > 300) {
            lastEmit = now;
            /* 窗口重建/销毁期间 send 可能抛错；它在 stdout 事件回调里，不能让异常冒到事件循环。 */
            try { send('job:stream', { id, data: JSON.stringify({ buildCount: Number(line.slice(2)) || 0 }) }); } catch (e) { /* 窗口已销毁 */ }
          }
        } else if (tag === 'E') { errMsg = Number(line.slice(2)); }
      };
      const stdoutDec = new TextDecoder('utf-8'); // stream:true 语义由 decode 第二参提供，跨 64KB 块的多字节中文文件名不被截断
      proc.stdout.on('data', (d: Buffer) => {
        out += stdoutDec.decode(d, { stream: true });
        let i: number;
        while ((i = out.indexOf('\n')) >= 0) { const line = out.slice(0, i).replace(/\r$/, ''); out = out.slice(i + 1); handleLine(line); }
      });
      proc.stderr.on('data', (d: Buffer) => { errOut += d.toString('utf8'); if (errOut.length > 8000) errOut = errOut.slice(-4000); });
      proc.on('error', (err: unknown) => reject(err));
      proc.on('exit', (code: number | null) => {
        out += stdoutDec.decode();
        if (out.trim()) { for (const l of out.split(/\r?\n/)) if (l.trim()) handleLine(l.trim()); }
        if (errMsg === 5) return reject(new Error('需要管理员权限：读取 NTFS 索引（USN）要求以管理员身份运行核核工具箱'));
        if (errMsg != null) return reject(new Error('NTFS 索引失败（Win32 错误 ' + errMsg + '），该分区可能不是 NTFS 格式'));
        if (code !== 0) return reject(new Error('索引进程退出码 ' + code + (errOut ? '：' + errOut.split(/\r?\n/).filter(l => l.trim()).slice(-2).join(' ') : '')));
        if (!count) return reject(new Error('未读取到任何文件记录（分区可能不是 NTFS）'));
        resolve();
      });
    });
    searchIndexes.set(drive, { map, count, builtAt: Date.now() });
    return { drive, count };
    } finally { jobs.delete(id); }
  });
  handle(CH.SEARCH.QUERY, async (e, payload: { q?: unknown; drive?: unknown; limit?: unknown; stat?: unknown }) => {
    const { q, drive, limit, stat } = payload;
    const query = String(q || '').trim().toLowerCase();
    if (!query) return { rows: [], total: 0, ms: 0 };
    const t0 = Date.now();
    const limitRaw = Number(limit);
    const cap = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(2000, Math.floor(limitRaw)) : 300;
    const rows: QueryRow[] = [];
    const scanIdx = (driveLetter: string, idx: IndexRecord): boolean => {
      for (const [frn, rec] of idx.map) {
        if (rec[1].toLowerCase().includes(query)) {
          rows.push({ frn, drive: driveLetter, name: rec[1], dir: rec[2] });
          if (rows.length >= cap) return true;
        }
      }
      return false;
    };
    const driveKey = typeof drive === 'string' ? drive.trim().toUpperCase() : '';
    const wantIdx = driveKey ? searchIndexes.get(driveKey) : undefined;
    if (driveKey && wantIdx) scanIdx(driveKey, wantIdx);
    else for (const [driveLetter, idx] of searchIndexes) { if (scanIdx(driveLetter, idx)) break; }
    for (const r of rows) { r.path = searchResolvePath(r.drive as string, r.frn as number); delete r.frn; }
    if (stat) {
      await Promise.all(rows.slice(0, 400).map(async (r) => {
        if (r.dir) return;
        try { const st = await fsp.stat(r.path as string); r.size = st.size; r.mtime = st.mtimeMs; } catch (err) { /* 文件已删除 */ }
      }));
    }
    return { rows, total: rows.length, ms: Date.now() - t0 };
  });
  handle(CH.SEARCH.ES, async (e, payload: { q?: unknown; limit?: unknown }) => {
    const { q, limit } = payload;
    const es = await findEsExeAsync();
    if (!es) throw new Error('未找到 es.exe（Everything 命令行工具），请安装 Everything 后重试');
    const query = String(q || '').trim();
    if (!query) return { rows: [], total: 0, ms: 0 };
    const t0 = Date.now();
    const limitRaw = Number(limit);
    const esLimit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(2000, Math.floor(limitRaw)) : 300;
    const r = await runCmd(es, ['-n', String(esLimit), query], { timeout: 15000, encoding: 'utf8' });
    const rows: EsRow[] = [];
    for (const line of (r.stdout || '').split(/\r?\n/)) {
      const p = line.trim();
      if (!p) continue;
      rows.push({ path: p, name: path.basename(p), dir: false, size: 0, mtime: 0 });
    }
    await Promise.all(rows.slice(0, 400).map(async (row) => {
      try { const st = await fsp.stat(row.path); row.dir = st.isDirectory(); if (!row.dir) { row.size = st.size; row.mtime = st.mtimeMs; } } catch (err) { /* 文件已删除 */ }
    }));
    return { rows, total: rows.length, ms: Date.now() - t0 };
  });
  handle(CH.SEARCH.QUICK, (e, req: { root?: unknown; q?: unknown; limit?: unknown; clientToken?: unknown }) => {
    const { root, q, limit, clientToken } = req;
    const query = String(q || '').trim().toLowerCase();
    if (!query) return { id: null };
    const id = 'qs' + (jobSeqRef.inc());
    /* 渲染层每次请求带一个 clientToken，原样附在 job:stream 上。 */
    const qsToken = typeof clientToken === 'string' && clientToken ? clientToken : '';
    /* send 在窗口销毁/重建时可能抛错：扫描是异步自跑的，emit 抛出去会让
     * jobs.delete(id) 被跳过、任务永久留在 jobs 表里，这里统一吞掉发送失败。 */
    const emit = (payload: Record<string, unknown>): void => {
      try { send('job:stream', qsToken ? { id, qsToken, ...payload } : { id, ...payload }); } catch (e) { /* 窗口已销毁 */ }
    };
    /* 【root 必须是绝对路径】 */
    if (typeof root !== 'string' || !root.trim() || !path.isAbsolute(root)) {
      emit({ data: JSON.stringify({ done: true, error: '请先选择要搜索的目录' }) });
      return { id };
    }
    const cancelRef = { canceled: false };
    const kill = (): void => { cancelRef.canceled = true; };
    jobs.set(id, { cancel: kill });
    setLatestCancelable(kill);
    (async () => {
      const t0 = Date.now();
      const limitRaw = Number(limit);
      const cap = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(3000, Math.floor(limitRaw)) : 500;
      let matched = 0, scanned = 0, lastSend = 0;
      let batch: Array<{ path: string; name: string; dir: boolean }> = [];
      const sendBatch = (): void => { if (batch.length) { emit({ data: JSON.stringify({ rows: batch }) }); batch = []; } };
      const walk = async (dir: string, depth: number): Promise<void> => {
        if (cancelRef.canceled || matched >= cap || depth > 32) return;
        let entries: Dirent[];
        try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (err) { return; }
        for (const ent of entries) {
          if (cancelRef.canceled || matched >= cap) return;
          const full = dir.replace(/[\\/]+$/, '') + '\\' + ent.name;
          scanned++;
          const now = Date.now();
          if (now - lastSend > 500) { lastSend = now; emit({ data: JSON.stringify({ scanned }) }); }
          if (ent.name.toLowerCase().includes(query)) {
            matched++;
            batch.push({ path: full, name: ent.name, dir: ent.isDirectory() });
            if (batch.length >= 25) sendBatch();
          }
          if (ent.isDirectory() && !ent.isSymbolicLink()) await walk(full, depth + 1);
        }
      };
      try { await walk(root, 0); } catch (err) { sendBatch(); emit({ data: JSON.stringify({ done: true, error: (err as Error).message }) }); jobs.delete(id); return; }
      sendBatch();
      emit({ data: JSON.stringify({ done: true, matched, scanned, ms: Date.now() - t0, canceled: cancelRef.canceled }) });
      jobs.delete(id);
    })().catch(() => { /* 最后几行 send 在窗口关闭后会抛；任务已清理，吞掉即可 */ });
    return { id };
  });

  /* 【预热入口】search:env 要查卷（PowerShell）+ net session + 找 es.exe，
   * 实测 2.2 秒。启动后后台跑一遍，用户打开全局搜索时不用等。 */
  return {
    warm: async () => { await cSearchEnv.get().catch(() => {}); },
  };
};