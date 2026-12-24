/* 启动清扫：临时文件、孤儿剪贴板图片与预览转换产物（只清本应用自有前缀）。 */
import type fs = require('fs');
import type pathModule = require('path');

interface AppLike { getPath(name: string): string }
interface ClipThumbsLike {
  sweepThumbDir(fsp: unknown, dir: string, used: Set<string>): Promise<unknown>;
  thumbDirOf(dir: string): string;
}
interface SweepsDeps {
  app: AppLike;
  fsp: typeof fs.promises;
  path: typeof pathModule;
  ClipThumbs: ClipThumbsLike;
  isOwnTempName: (name: string) => boolean;
  storeGet: (key: string, def?: unknown) => unknown;
  isStoreLoadFailed: () => boolean;
}

function historyFile(item: unknown): string {
  if (!item || typeof item !== 'object') return '';
  const file = (item as { file?: unknown }).file;
  return typeof file === 'string' ? file : '';
}

export = function createSweeps({ app, fsp, path, ClipThumbs, isOwnTempName, storeGet, isStoreLoadFailed }: SweepsDeps) {
/* ================= 启动清扫（临时文件 / 孤儿录制目录 / 孤儿剪贴板图片） ================= */
// 截图临时 PNG 与录制分段是「写一次就丢」的产物；崩溃或强杀会留下残骸。
// 只在启动时清一次，且按 mtime 保留最近的，避免误删正在进行的会话。
// 只处理本应用自己的临时产物（hehe- 前缀白名单），绝不整目录清空。
async function sweepTempFiles(maxAgeMs = 24 * 3600 * 1000): Promise<number> {
  const tmp = app.getPath('temp');
  const now = Date.now();
  let removed = 0;
  const entries = await fsp.readdir(tmp).catch(() => [] as string[]);
  for (const n of entries) {
    if (!isOwnTempName(n)) continue;
    const full = path.join(tmp, n);
    try {
      const lst = await fsp.lstat(full);
      if (lst.isSymbolicLink()) {
        if (now - lst.mtimeMs > maxAgeMs) {
          try { await fsp.unlink(full); removed++; } catch (e) { /* 已被其他进程删除 */ }
        }
        continue;
      }
      if (now - lst.mtimeMs <= maxAgeMs) continue; // 最近的保留
      if (lst.isDirectory()) await fsp.rm(full, { recursive: true, force: true });
      else await fsp.unlink(full);
      removed++;
    } catch (e) { /* 单个残留清理失败不阻断启动 */ }
  }
  return removed;
}
async function sweepPreviewTmp(maxAgeMs = 24 * 3600 * 1000): Promise<number> {
  const dir = path.join(app.getPath('userData'), 'preview-tmp');
  const now = Date.now();
  let removed = 0;
  let entries: string[];
  try { entries = await fsp.readdir(dir); } catch (e) { return 0; }
  for (const n of entries) {
    const full = path.join(dir, n);
    try {
      const st = await fsp.lstat(full);
      if (now - st.mtimeMs <= maxAgeMs) continue;
      if (st.isDirectory()) await fsp.rm(full, { recursive: true, force: true });
      else await fsp.unlink(full);
      removed++;
    } catch (e) { /* 单个残留清理失败继续 */ }
  }
  return removed;
}

async function sweepClipImages(): Promise<number> {
  // 依赖 store 已加载：删掉 clipHistory 里已无引用的图片文件
  // store 没读出来时 clipHistory 是空数组，used 为空 → 所有图片都被判成孤儿。
  // 这种情况下宁可一个都不删（留点垃圾可以接受，把用户剪贴板历史删光不行）。
  const storeLoadFailed = isStoreLoadFailed();
  if (storeLoadFailed) { console.warn('[sweep] store 加载失败，跳过孤儿剪贴板图片清扫'); return 0; }
  // JSON 解析成功但缺 clipHistory 字段（手工编辑/旧版本升级）时同样会删光，必须单独判断。
  const hist = storeGet('clipHistory', null);
  if (!Array.isArray(hist)) { console.warn('[sweep] clipHistory 缺失或类型异常，跳过清扫'); return 0; }
  const items = hist as unknown[];
  // 历史里一条图片引用都没有、而目录里确实有图片：几乎肯定是数据异常，不清理
  const hasImgRef = items.some(it => historyFile(it));
  try {
    const dir = path.join(app.getPath('userData'), 'clip-img');
    const names = await fsp.readdir(dir);
    const pngs = names.filter(n => /\.(?:png|jpe?g|webp|gif)$/i.test(n));
    if (!hasImgRef && pngs.length > 0) {
      console.warn('[sweep] clipHistory 里没有任何图片引用，但 clip-img 有', pngs.length, '个文件，跳过清扫');
      return 0;
    }
    const used = new Set<string>();
    for (const it of items) {
      const file = historyFile(it);
      if (file) used.add(path.resolve((it as { file: string }).file).toLowerCase());
    }
    let removed = 0;
    for (const n of pngs) {
      const full = path.resolve(path.join(dir, n));
      if (used.has(full.toLowerCase())) continue;
      try { await fsp.unlink(full); removed++; } catch (e) { /* 单个文件删除失败继续 */ }
    }
    await ClipThumbs.sweepThumbDir(fsp, ClipThumbs.thumbDirOf(dir), used); return removed;
  } catch (e) { return 0; }
}

  function scheduleStartupSweeps(): void {
    setTimeout(() => {
      Promise.all([sweepTempFiles(), sweepClipImages(), sweepPreviewTmp()])
        .then(([n1, n2, n3]) => { if (n1 || n2 || n3) console.log('[sweep] 清理临时文件', n1, '个，孤儿剪贴板图片', n2, '个，预览转换产物', n3, '个'); })
        .catch(() => {});
    }, 4000);
  }

  return { sweepTempFiles, sweepPreviewTmp, sweepClipImages, scheduleStartupSweeps };
};