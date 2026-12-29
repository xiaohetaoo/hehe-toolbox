(function () {
  'use strict';
  const w = window;
  function T(key: string, fallback: string, vars?: Record<string, string | number>): string {
    try {
      if (w.i18n && typeof w.i18n.t === 'function') {
        const s = w.i18n.t('resultActions.' + key, vars);
        if (s && s !== 'resultActions.' + key) return s;
      }
    } catch (e) { /* 回退中文 */ }
    let s = fallback;
    if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
    return s;
  }
  function RD(): { dirname?: (p: string) => string } | null { return w.RecentDirs || null; }
  function dirname(p: string): string {
    const rd = RD();
    if (rd && rd.dirname) return rd.dirname(p);
    const s = String(p || '').replace(/[\\/]+$/, '');
    const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return i > 0 ? s.slice(0, i) : '';
  }
  function uniqPaths(list: unknown): string[] {
    const out: string[] = [];
    for (const p of (Array.isArray(list) ? list : [list])) {
      if (typeof p === 'string' && p.trim() && !out.includes(p.trim())) out.push(p.trim());
    }
    return out;
  }
  function outputDirOf(opts: ResultActionOptions, outputs: string[]): string {
    if (opts.outputDir) return opts.outputDir;
    if (opts.outputIsDir && outputs[0]) return outputs[0];
    if (outputs[0]) return dirname(outputs[0]);
    return '';
  }
  function toast(msg: string, type?: string, ms?: number): void { if (w.ui && w.ui.toast) w.ui.toast(msg, type || 'info', ms); }
  function invoke(ch: string, ...args: unknown[]): Promise<unknown> { return w.api && w.api.invoke ? w.api.invoke(ch, ...args) : Promise.resolve(); }
  function clearPicker(picker: unknown): void {
    if (!picker) return;
    const p = picker as { clear?: () => void; list?: { clear?: () => void } };
    try {
      if (typeof p.clear === 'function') p.clear();
      else if (p.list && typeof p.list.clear === 'function') p.list.clear();
    } catch (e) { /* 清空失败不影响关闭结果条 */ }
  }
  function scrollToPicker(page: HTMLElement): void {
    const p = page.querySelector<HTMLElement>('.picker .dz, .picker [role="button"]') || page.querySelector<HTMLElement>('.picker');
    if (p) {
      try { p.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* 旧引擎 */ }
      try { if (typeof p.focus === 'function') p.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
      p.classList.add('result-keep-flash');
      setTimeout(() => p.classList.remove('result-keep-flash'), 900);
    }
  }
  function removeBar(page: HTMLElement | null): void {
    if (!page) return;
    page.querySelectorAll('.result-actions').forEach((el: Element) => el.remove());
  }
  function buildBar(page: HTMLElement, kind: 'success' | 'error', opts: ResultActionOptions): HTMLElement {
    removeBar(page);
    const outputs = uniqPaths(opts.outputs || []);
    const outDir = outputDirOf(opts, outputs);
    const bar = w.ui.div('result-actions ' + kind);
    bar.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    const titleText = kind === 'error'
      ? T('failTitle', '处理失败')
      : (outputs.length ? T('successTitle', '处理完成（{n} 个输出）', { n: outputs.length }) : T('doneTitle', '处理完成'));
    bar.appendChild(w.ui.h('div', { class: 'result-actions-title' }, titleText));
    if (kind === 'error' && opts.error) {
      bar.appendChild(w.ui.h('div', { class: 'result-actions-error' }, String(opts.error)));
    } else if (outputs.length) {
      const first = outputs[0];
      bar.appendChild(w.ui.h('div', { class: 'result-actions-target', title: first }, first));
    }
    const row = w.ui.div('result-actions-row');
    const add = (label: string, cls: string, fn: (ev?: MouseEvent) => void, disabled?: boolean): HTMLButtonElement => {
      const b = w.ui.btn(label, 'btn-sm ' + (cls || 'btn-secondary'), fn);
      if (disabled) b.disabled = true;
      row.appendChild(b);
      return b;
    };
    if (kind === 'success') {
      if (outDir) add(T('openDir', '打开输出目录'), 'btn-primary', () => {
        invoke(w.Channels.CHANNELS.FS.OPEN_PATH, outDir).catch((e: unknown) => toast(w.api.errText ? w.api.errText(e) : String(e), 'error'));
      });
      if (outputs.length) add(T('copyPaths', '复制路径'), '', () => {
        if (w.ui.copyText) w.ui.copyText(outputs.join('\n'));
      });
      add(T('again', '再处理一个'), '', () => {
        if (typeof opts.onAgain === 'function') { opts.onAgain(); }
        else {
          page.querySelectorAll('.picker').forEach((el: Element) => clearPicker((el as HTMLElement & { __picker?: unknown }).__picker));
          const ta = page.querySelector<HTMLTextAreaElement>('textarea:not([readonly])');
          if (ta) ta.value = '';
        }
        removeBar(page);
        scrollToPicker(page);
      });
      add(T('keepSettings', '沿用当前设置'), '', () => {
        scrollToPicker(page);
        toast(T('keepSettingsHint', '当前设置已保留，继续选择或拖入文件即可'), 'info', 1800);
      });
    } else {
      add(T('retry', '重试'), 'btn-primary', () => {
        if (typeof opts.onRetry === 'function') { opts.onRetry(); return; }
        removeBar(page);
        const primaries = Array.from(page.querySelectorAll<HTMLButtonElement>('.btn-primary')).filter((b: HTMLButtonElement) => !b.closest('.result-actions') && !b.disabled);
        const primary = primaries[primaries.length - 1];
        if (primary) primary.click();
      });
      if (opts.error) add(T('copyError', '复制错误'), '', () => {
        if (w.ui.copyText) w.ui.copyText(String(opts.error));
      });
      if (outDir) add(T('checkOutDir', '检查输出目录'), '', () => {
        invoke(w.Channels.CHANNELS.FS.OPEN_PATH, outDir).catch((e: unknown) => toast(w.api.errText ? w.api.errText(e) : String(e), 'error'));
      });
    }
    bar.appendChild(row);
    if (page.isConnected !== false) page.appendChild(bar);
    try { bar.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
    return bar;
  }

  w.ResultActions = {
    success(page: HTMLElement, opts?: ResultActionOptions): HTMLElement | null { return page ? buildBar(page, 'success', opts || {}) : null; },
    failure(page: HTMLElement, opts?: ResultActionOptions): HTMLElement | null { return page ? buildBar(page, 'error', opts || {}) : null; },
    batch(page: HTMLElement, opts?: ResultActionOptions & { skip?: boolean; done?: number }): HTMLElement | null {
      const o = opts || {};
      if (o.skip || !page) return null;
      if (typeof o.done === 'number' && o.done > 0) return buildBar(page, 'success', o);
      return buildBar(page, 'error', o);
    },
    outcome(page: HTMLElement, opts?: ResultActionOptions): HTMLElement | null {
      const o = opts || {};
      if (!page) return null;
      const outs = uniqPaths(o.outputs || []);
      if (outs.length) return buildBar(page, 'success', Object.assign({}, o, { outputs: outs }));
      return buildBar(page, 'error', o);
    },
    remove: removeBar,
    outputDirOf,
  };
})();