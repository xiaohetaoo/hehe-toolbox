interface DirentLike {
  name: string;
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
  isFile(): boolean;
}

interface FspLike {
  readdir(dir: string, opts: { withFileTypes: true }): Promise<DirentLike[]>;
  stat(file: string): Promise<{ size: number }>;
}

interface PathLike {
  resolve(...parts: string[]): string;
  join(...parts: string[]): string;
}

interface CollectOptions {
  maxEntries?: number;
  wantSize?: boolean;
}

interface CollectResult {
  links: string[];
  scanned: number;
  truncated: boolean;
  bytes: number;
  files: number;
  dirs: number;
}

function createCollectLinks({ fsp, path }: { fsp: FspLike; path: PathLike }): (root: string, opts?: CollectOptions) => Promise<CollectResult> {
  return async function collectLinks(root: string, opts?: CollectOptions): Promise<CollectResult> {
    const o: CollectOptions = opts || {};
    const maxEntries = o.maxEntries || 200000;
    const wantSize = !!o.wantSize;
    const found: string[] = [];
    let scanned = 0;
    let truncated = false;
    let bytes = 0;
    let files = 0;
    let dirs = 0;
    const stack: string[] = [path.resolve(root)];
    while (stack.length) {
      const cur = stack.pop();
      if (cur === undefined) break;
      let ents: DirentLike[];
      try { ents = await fsp.readdir(cur, { withFileTypes: true }); } catch (err) { continue; }
      dirs++;
      for (const d of ents) {
        scanned++;
        if (scanned > maxEntries) { truncated = true; break; }
        const full = path.join(cur, d.name);
        if (d.isSymbolicLink()) { found.push(full); continue; }
        if (d.isDirectory()) { stack.push(full); continue; }
        if (wantSize && d.isFile()) {
          try {
            const st = await fsp.stat(full);
            bytes += st.size;
            files++;
          } catch (err) { /* 忽略单个文件失败 */ }
        }
      }
      if (truncated) break;
    }
    return { links: found, scanned, truncated, bytes, files, dirs };
  };
}

export = createCollectLinks;