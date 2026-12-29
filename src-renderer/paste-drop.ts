/* 纯粘贴型工具的统一文件拖放入口（TypeScript 源）。 */
interface PasteRoot {
  i18n?: { lang?: string; t: (k: string, vars?: Record<string, unknown> | null) => string };
  ui?: { toast?: (msg: string, type?: string, ms?: number) => void };
  api: { invoke: (ch: string, ...args: unknown[]) => Promise<unknown>; getPathForFile?: (f: unknown) => string; errText?: (e: unknown) => string };
  Channels: { CHANNELS: { FS: { READ_TEXT: string } } };
  __renderingTool?: string;
  DropOpen?: { takePending: (id: string, ms: number) => { paths?: string[] } | null };
  PasteDrop?: unknown;
}
(function (root: PasteRoot) {
  'use strict';
  interface PasteFileObj { name?: string; size?: number; text?: () => Promise<string> }
  interface RawItem { path: string; file: PasteFileObj | null; name: string }
  interface Entry { path: string; name: string; text: string; size?: number | null; encoding?: string | null }
  interface PasteOpts {
    toolId?: string; accept?: unknown; multiple?: boolean; single?: boolean;
    onFiles: (entries: Array<Entry | { path: string; name: string }>) => unknown;
    onUnsupported?: (list: string, label: string) => void;
    directory?: boolean; silent?: boolean; loadedText?: string;
  }
  const MAX_TEXT_BYTES = 8 * 1024 * 1024;

  function baseName(p: unknown): string {
    return String(p || '').split(/[\\/]/).pop() || '';
  }
  function extOf(name: unknown): string {
    const m = /\.([^./\\]+)$/.exec(String(name || '').toLowerCase());
    return m ? m[1] : '';
  }
  function acceptInfo(accept: unknown): { test: (name: string) => boolean; label: string } {
    if (!accept) return { test: () => true, label: tr('pasteDrop.anyFile', null, '任意文件') };
    if (typeof accept === 'function') return { test: (name: string) => { try { return !!(accept as (n: string) => unknown)(name); } catch (e) { return false; } }, label: '' };
    if (accept instanceof RegExp) return { test: (name: string) => accept.test(name), label: String(accept) };
    const list = (Array.isArray(accept) ? accept : String(accept).split(/[,\s]+/)).map((x: unknown) => String(x).toLowerCase().replace(/^\./, '')).filter(Boolean);
    return {
      test: (name: string) => list.includes(extOf(name)),
      label: list.map((x: string) => '.' + x).join('、'),
    };
  }
  function isFilesDrag(e: DragEvent): boolean {
    const types = e.dataTransfer && e.dataTransfer.types;
    return !!(types && Array.prototype.indexOf.call(types, 'Files') >= 0);
  }

  function tr(key: string, vars: Record<string, unknown> | null, fallback: string): string {
    try {
      const i = root.i18n;
      if (i && typeof i.t === 'function') {
        const v = i.t(key, vars);
        if (v && v !== key) return v;
      }
    } catch (e) {}
    return fallback;
  }
  function sep(): string { return (root.i18n && root.i18n.lang === 'en') ? ', ' : '、'; }

  function attach(page: (HTMLElement & { __consumePendingDrop?: unknown }) | null, opts: PasteOpts | null | undefined): { consumePendingDrop: (id?: string) => Promise<void>; acceptPaths: (paths: string[], fileObjs?: PasteFileObj[]) => Promise<void> } | null {
    if (!page || !opts || typeof opts.onFiles !== 'function') return null;
    const host = page as HTMLElement & { __consumePendingDrop?: unknown };
    const alive = (): boolean => host.isConnected !== false;
    const toolId = opts.toolId || root.__renderingTool || '';
    const acc = acceptInfo(opts.accept);
    const multiple = opts.multiple !== false && opts.single !== true;
    let busy = false;
    let dragDepth = 0;

    function toast(msg: string, type?: string, ms?: number): void {
      if (root.ui && root.ui.toast) root.ui.toast(msg, type || 'info', ms);
    }
    function showUnsupported(names: string[]): void {
      const list = names.map(baseName).slice(0, 3).join(sep());
      const support = acc.label ? tr('pasteDrop.support', { label: acc.label }, '（支持：' + acc.label + '）') : '';
      if (opts && opts.onUnsupported) opts.onUnsupported(list, acc.label);
      else toast(tr('pasteDrop.unsupported', { files: list }, '不支持的文件类型：' + list) + support, 'warn', 4200);
    }
    async function readEntry(file: PasteFileObj | null, path: string): Promise<Entry> {
      if (path) {
        const r = await root.api.invoke(root.Channels.CHANNELS.FS.READ_TEXT, path) as { content?: string; size?: number; encoding?: string } | null;
        return { path, name: baseName(path), text: r && r.content != null ? r.content : '', size: r && r.size, encoding: r && r.encoding };
      }
      if (file && typeof file.text === 'function') {
        if ((file.size || 0) > MAX_TEXT_BYTES) throw new Error(tr('pasteDrop.tooBig', null, '文件超过 8MB 限制'));
        const text = await file.text();
        return { path: '', name: file.name || tr('pasteDrop.textName', null, '拖入文本'), text, size: file.size, encoding: 'utf8' };
      }
      throw new Error(tr('pasteDrop.pathFail', null, '无法读取拖入的文件路径'));
    }

    function buildRawItems(paths: string[], fileObjs?: PasteFileObj[]): RawItem[] {
      const objs = fileObjs || [];
      const raw: RawItem[] = (paths || []).map((p, i) => ({ path: p, file: objs[i] || null, name: baseName(p) }));
      if (!raw.length && objs.length) {
        for (const f of objs) raw.push({ path: '', file: f, name: f.name || tr('pasteDrop.fileName', null, '拖入文件') });
      }
      return raw;
    }

    function partitionAccepted(raw: RawItem[]): { ok: RawItem[]; badNames: string[] } {
      const ok: RawItem[] = [];
      const badNames: string[] = [];
      for (const item of raw) {
        if (acc.test(item.name)) ok.push(item);
        else badNames.push(item.name);
      }
      return { ok, badNames };
    }

    async function readChosenEntries(chosen: RawItem[]): Promise<Entry[]> {
      const entries: Entry[] = [];
      for (const item of chosen) {
        try {
          const entry = await readEntry(item.file, item.path);
          if (acc.test(entry.name)) entries.push(entry);
        } catch (e) {
          const nm = item.name || tr('pasteDrop.fileWord', null, '文件');
          const em = root.api && root.api.errText ? root.api.errText(e) : String(e);
          toast(tr('pasteDrop.readFail', { name: nm, e: em }, '读取失败（' + nm + '）：' + em), 'error', 4200);
        }
      }
      return entries;
    }

    function chooseAccepted(ok: RawItem[]): RawItem[] {
      const chosen = multiple ? ok : ok.slice(0, 1);
      if (!multiple && ok.length > 1) toast(tr('pasteDrop.single', { name: chosen[0].name }, '一次只读取一个文件，已使用第一个：' + chosen[0].name), 'info', 2600);
      return chosen;
    }

    async function deliverEntries(entries: Entry[]): Promise<void> {
      if (!entries.length || !alive()) return;
      const ret = await opts!.onFiles(entries);
      if (ret === false) return;
      if (alive() && !opts!.silent && entries.length) {
        const names = entries.map((x) => x.name).join(sep());
        toast(opts!.loadedText || tr('pasteDrop.loaded', { names }, '已载入：' + names), 'success', 1800);
      }
    }

    async function acceptPaths(paths: string[], fileObjs?: PasteFileObj[]): Promise<void> {
      if (busy) { toast(tr('pasteDrop.busy', null, '正在读取上一批文件，请稍候再拖入'), 'warn', 2200); return; }
      const raw = buildRawItems(paths, fileObjs);
      if (!raw.length) return;
      const { ok, badNames } = partitionAccepted(raw);
      if (!ok.length) { showUnsupported(badNames); return; }
      if (badNames.length) showUnsupported(badNames);
      const chosen = chooseAccepted(ok);
      busy = true;
      try {
        const entries = await readChosenEntries(chosen);
        await deliverEntries(entries);
      } catch (e) {
        const em = root.api && root.api.errText ? root.api.errText(e) : String(e);
        toast(tr('pasteDrop.handleFail', { e: em }, '处理拖入文件失败：' + em), 'error', 4200);
      } finally {
        busy = false;
      }
    }

    host.dataset.pasteDrop = '1';
    host.addEventListener('dragenter', (e) => {
      if (!isFilesDrag(e)) return;
      e.preventDefault(); e.stopPropagation();
      dragDepth++;
      host.classList.add('paste-drop-over');
    });
    host.addEventListener('dragover', (e) => {
      if (!isFilesDrag(e)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      host.classList.add('paste-drop-over');
    });
    host.addEventListener('dragleave', (e) => {
      if (!isFilesDrag(e)) return;
      e.stopPropagation();
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0 || (e.relatedTarget && !host.contains(e.relatedTarget as Node))) {
        dragDepth = 0;
        host.classList.remove('paste-drop-over');
      }
    });
    function extractDropPairs(e: DragEvent): Array<{ path: string; file: File }> {
      const files = e.dataTransfer && e.dataTransfer.files ? [...e.dataTransfer.files] : [];
      const pairs: Array<{ path: string; file: File }> = [];
      for (const f of files) {
        let p = '';
        try { p = root.api.getPathForFile ? root.api.getPathForFile(f) : ''; } catch (err) { p = ''; }
        if (p) pairs.push({ path: p, file: f });
      }
      return pairs;
    }

    async function handleDirectoryDrop(pairs: Array<{ path: string; file: File }>): Promise<void> {
      if (!pairs.length) { toast(tr('pasteDrop.noPath', null, '无法获取拖入项目的路径'), 'error'); return; }
      try {
        await opts!.onFiles(pairs.map((x) => ({ path: x.path, name: baseName(x.path) })));
      } catch (err) {
        const em = root.api && root.api.errText ? root.api.errText(err) : String(err);
        toast(tr('pasteDrop.handleFail', { e: em }, '处理拖入文件失败：' + em), 'error', 4200);
      }
    }

    async function handleFileDrop(pairs: Array<{ path: string; file: File }>): Promise<void> {
      await acceptPaths(pairs.map((x) => x.path), pairs.map((x) => x.file));
    }

    host.addEventListener('drop', async (e) => {
      if (!isFilesDrag(e)) return;
      e.preventDefault(); e.stopPropagation();
      dragDepth = 0;
      host.classList.remove('paste-drop-over');
      const pairs = extractDropPairs(e);
      if (opts!.directory) {
        await handleDirectoryDrop(pairs);
        return;
      }
      await handleFileDrop(pairs);
    });

    async function consumePendingDrop(explicitToolId?: string): Promise<void> {
      const id = explicitToolId || toolId;
      if (!id || !root.DropOpen || typeof root.DropOpen.takePending !== 'function') return;
      const pending = root.DropOpen.takePending(id, 30000);
      if (!pending || !pending.paths || !pending.paths.length) return;
      await acceptPaths(pending.paths, []);
    }
    host.__consumePendingDrop = consumePendingDrop;
    setTimeout(() => { consumePendingDrop(toolId).catch(() => {}); }, 0);
    return { consumePendingDrop, acceptPaths };
  }

  function consumePending(el: (HTMLElement & { __consumePendingDrop?: (id: string) => void }) | null, toolId: string): boolean {
    if (!el) return false;
    try {
      if (typeof el.__consumePendingDrop === 'function') { el.__consumePendingDrop(toolId); return true; }
      type ZoneEl = HTMLElement & { __picker?: { routePending?: () => void; consumePendingDrop?: (id: string) => void }; parentElement?: (HTMLElement & { __picker?: { routePending?: () => void; consumePendingDrop?: (id: string) => void } }) | null };
      const zone = (el.querySelector('.picker') || el.querySelector('.dropzone')) as ZoneEl | null;
      const api = zone && (zone.__picker || (zone.parentElement && zone.parentElement.__picker));
      if (api) { (api.routePending || (() => api.consumePendingDrop && api.consumePendingDrop(toolId)))(); return true; }
    } catch (e) { /* 交接失败不影响主功能 */ }
    return false;
  }

  root.PasteDrop = { attach, baseName, extOf, consumePending };
})((typeof window !== 'undefined' ? window : globalThis) as unknown as PasteRoot);
