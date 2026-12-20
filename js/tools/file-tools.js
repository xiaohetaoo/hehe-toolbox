/* 设计说明与历史注记见 docs/dev-notes/js-tools-file-tools.md */
/* 模块：文件处理 —— 批量重命名 / 批量改后缀 / 加密解密 / 分割合并 / 重复文件 */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { register } = window.Registry;
  const { escapeHtml, div, btn, guard, toast, copyText, confirmBox, alertBox, filePicker, renderTable, fmtBytes, progressEl } = window.ui;
  const { invoke } = window.api;
  const S = window.Status;   // 状态行语义状态（js/status.js）
  const exifLib = window.ExifLib;
  const isCurrentRun = (window.RunToken && window.RunToken.isCurrentRun)
    || ((capturedAt, current) => Number(capturedAt) === Number(current) && Number.isFinite(Number(capturedAt)));
  const MOD = 'file';

  const buildFailText = window.FailText.buildFailText;

  const { canWriteOnPage, snapMatches, runLimited, buildRenamePlan } = window.FileToolsUtil;
  const collectFiles = (d, r, a) => window.FileToolsUtil.collectFiles(invoke, Channels.CHANNELS.FS.LIST, d, r, a);
  function finishBatchOnPage(page, ok, failures, report) {
    return window.FileToolsUtil.finishBatchOnPage(page, ok, failures, report, toast, T);
  }

  /* ---------- 批量重命名 ---------- */
  const T = (zh, vars) => (typeof TT === 'function' ? TT('filetools', zh, vars) : zh);
  register({ i18n: true,
    id: 'batch-rename', name: '批量重命名', nameEn: 'Batch Rename', module: MOD, icon: 'pencil',
    desc: '前缀/后缀、序号、查找替换、正则替换、大小写，先预览后执行', descEn: 'Rename many files with prefixes, numbering or EXIF shot time, with a live preview',
    keywords: ['重命名', '批量', 'rename', '正则'],
    render(page) {
      let files = [];
      let dirMode = false;
      // 目录加载是「批量灌入」，要跳过 onChange 的 dirMode 重置
      let selfLoad = false;

      (async () => {
        try {
          const reg = await invoke(Channels.CHANNELS.STORE.GET, 'renameStaged', []); if (page.isConnected === false) return;
          const pending = (Array.isArray(reg) ? reg : []).filter((x) => x && x.tmp && !x.done);
          if (!pending.length) return;
          const lines = pending.map((x) => '· ' + x.tmp + '\n  → ' + x.from).join('\n');
          if (!(await confirmBox({
            title: T('上次重命名未完成'),
            message: T('检测到上次批量重命名中途被打断，') + pending.length + T(' 个文件还停在临时名下：\n\n')
              + lines + T('\n\n是否把它们全部恢复成原来的文件名？（也可以之后手动去掉文件名的 .hehe-ren-… 前缀部分）'),
            okText: T('一键恢复'),
          }))) return; if (page.isConnected === false) return;
          let restored = 0;
          const stillPending = [];
          for (const x of pending) {
            try { await invoke(Channels.CHANNELS.FS.RENAME, x.tmp, x.from, false); restored++; }
            catch (e) { stillPending.push(x); }
          }
          await invoke(Channels.CHANNELS.STORE.SET, 'renameStaged', stillPending);
          if (page.isConnected !== false) toast(restored ? T('已恢复 ') + restored + T(' 个文件') + (stillPending.length ? '，' + stillPending.length + T(' 个失败（可能已被移动）') : '')
            : T('恢复失败：文件可能已被移动或删除'), restored ? 'success' : 'warn');
        } catch (e) { /* 恢复是增强功能，失败不影响工具本身 */ }
      })();

      const picker = filePicker({
        text: T('选择或拖入要重命名的文件（可多选）'),
        onChange: (items) => {
          files = items.map((x) => x.path);
          if (!selfLoad) { dirMode = false; safePreview(); }
        }
      });
      const dirInput = h('input', { class: 'input input-sm', placeholder: T('或输入目录路径（重命名目录内所有文件）'), style: { flex: '1' } });
      const loadDirBtn = btn(T('加载目录'), 'btn-sm btn-secondary', async () => {
        const d = dirInput.value.trim();
        if (!d) return;
        try {
          const list = await invoke(Channels.CHANNELS.FS.LIST, d);
          const found = list.filter(x => !x.isDir && !x.isLink).map(x => x.path);
          selfLoad = true;
          try {
            picker.clear();
            picker.add(found);
            files = picker.paths;
            dirMode = true;
          } finally { selfLoad = false; }
          safePreview();
        } catch (e) { toast(window.api.errText(e), 'error'); }
      });
      const pickDirBtn = btn(T('选择目录…'), 'btn-sm btn-secondary', async () => {
        try {
          const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
          if (d && d[0]) { dirInput.value = d[0]; loadDirBtn.click(); }
        } catch (e) {
          if (dirInput.isConnected) toast(T('打开目录选择框失败：') + String((e && e.message) || e), 'error');
        }
      });

      const prefixIn = h('input', { class: 'input input-sm', placeholder: T('新前缀'), style: { width: '110px' } });
      const suffixIn = h('input', { class: 'input input-sm', placeholder: T('新后缀（文件名尾）'), style: { width: '130px' } });
      const startNum = h('input', { class: 'input input-sm', type: 'number', value: '1', style: { width: '70px' } });
      const findIn = h('input', { class: 'input input-sm', placeholder: T('查找（支持正则）'), style: { width: '140px' } });
      const replIn = h('input', { class: 'input input-sm', placeholder: T('替换为'), style: { width: '140px' } });
      const useRegex = h('input', { type: 'checkbox', class: 'checkbox' });
      const useExif = h('input', { type: 'checkbox', class: 'checkbox' });
      const exifTimeCache = new Map();
      const caseSel = h('select', { class: 'select input-sm' }, h('option', { value: '' }, T('大小写不变')), h('option', { value: 'lower' }, T('转小写')), h('option', { value: 'upper' }, T('转大写')));
      const extIn = h('input', { class: 'input input-sm', placeholder: T('改扩展名（如 .jpg）'), style: { width: '140px' } });
      const previewBox = div('');
      const prog = progressEl();
      prog.hide();

      let regexCache = new Map(), regexGen = 0;
      function rawBase(path) {
        const parts = path.split(/[\\/]/), name = parts.pop(), dot = name.lastIndexOf('.');
        const base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
        let nb = base;
        if (useExif.checked) { const t = exifTimeCache.get(path); if (t) { const p2 = (n) => String(n).padStart(2, '0'); nb = t.getFullYear() + '-' + p2(t.getMonth() + 1) + '-' + p2(t.getDate()) + '_' + p2(t.getHours()) + p2(t.getMinutes()) + p2(t.getSeconds()); } }
        /* 用 PathText.dirname 保留 UNC/盘符根形态，直接拼 parts 会丢反斜杠。 */
        const dir = (window.PathText && window.PathText.dirname(path)) || parts.join('\\');
        return { nb, ext, dir };
      }
      function renamedBase(path, b) {
        let nb = b.nb;
        if (!findIn.value) return nb;
        const RW = /** @type {any} */ (window).RegexWorker;
        if (useRegex.checked && RW && RW.audit && RW.audit(findIn.value).length) return null;
        if (!useRegex.checked) return nb.split(findIn.value).join(replIn.value);
        const hit = regexCache.get(path + '\0' + b.nb);
        return hit !== undefined ? hit : nb;
      }

      function decorateRename(nb, b, idx) {
        let out = nb;
        if (prefixIn.value) out = prefixIn.value + out;
        out = out + String(parseInt(startNum.value || '1') + idx);
        if (suffixIn.value) out += suffixIn.value;
        if (caseSel.value === 'lower') out = out.toLowerCase();
        if (caseSel.value === 'upper') out = out.toUpperCase();
        let ne = b.ext;
        if (extIn.value) ne = extIn.value.startsWith('.') ? extIn.value : '.' + extIn.value;
        return (b.dir ? b.dir.replace(/[\\/]+$/, '') + '\\' : '') + out + ne;
      }

      function newName(path, idx) {
        const b = rawBase(path);
        const nb = renamedBase(path, b);
        if (nb == null) return path;
        return decorateRename(nb, b, idx);
      }
      const toastAlive = (msg, type, dur) => { if (page.isConnected !== false) toast(msg, type, dur); };
      const replaceErrText = (r) => r.err ? r.err : (r.timedOutAt != null ? T('这个正则可能造成灾难性回溯，请改写后再试') : '');
      /* 正则替换交给 Worker 批量执行（3 秒超时），结果写入 regexCache 供同步 newName 读取。 */
      async function prepareRegex() {
        const gen = ++regexGen; if (!useRegex.checked || !findIn.value) { regexCache = new Map(); return true; }
        const RW = /** @type {any} */ (window).RegexWorker, items = files.map((p) => rawBase(p).nb);
        if (!RW || typeof RW.replaceMany !== 'function') {
          try { const re = new RegExp(findIn.value, 'g'), m = new Map(); files.forEach((p, i) => m.set(p + '\0' + items[i], items[i].replace(re, replIn.value))); regexCache = m; return true; } catch (e) { toastAlive(T('替换规则里的正则无效：') + window.api.errText(e), 'error'); return false; }
        }
        const r = await RW.replaceMany(findIn.value, 'g', items, replIn.value, { timeoutMs: RW.DEFAULT_TIMEOUT_MS || 3000 });
        if (gen !== regexGen) return false;
        const why = replaceErrText(r); if (why) { toastAlive(T('正则替换已中止：') + why, 'error', 5000); return false; }
        const m = new Map(); for (let i = 0; i < files.length; i++) { const it = r.results[i]; if (!it || !it.ok) { toastAlive(T('正则替换失败：') + ((it && it.err) || T('未知错误')), 'error', 5000); return false; } m.set(files[i] + '\0' + items[i], it.text); }
        regexCache = m; return true;
      }
      async function ensureExifTimes() {
        if (!useExif.checked) return;
        const todo = files.filter((p) => !exifTimeCache.has(p));
        for (const p of todo) {
          let t = null;
          try {
            const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p, 65536);
            if (r && r.b64) {
              const bin = atob(r.b64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              t = exifLib.pickShotTime(exifLib.parseExif(bytes));
            }
          } catch (e) { t = null; }
          if (!t) {
            // 退路：用文件修改时间。不这么做的话用户看到文件名纹丝不动
            try { const st = await invoke(Channels.CHANNELS.FS.STAT, p); if (st && st.mtime) t = new Date(st.mtime); } catch (e) {}
          }
          exifTimeCache.set(p, t);
        }
      }

      function safePreview() {
        return buildPreview().catch((e) => { try { if (page.isConnected !== false) toast(T('预览失败：') + window.api.errText(e), 'error'); } catch (x) {} });
      }

      async function exportCsv() {
        if (!files.length) return toast(T('请先添加文件'), 'warn');
        if (useExif.checked) { await ensureExifTimes(); }
        if (!(await prepareRegex())) return;
        /* 单元格转义/公式注入中和统一走 lib/csv-table.js 的 formatRows */
        const rows = [[T('原文件名'), T('新文件名'), T('完整路径')]];
        for (let i = 0; i < files.length; i++) {
          const p = files[i];
          const nn = newName(p, i);
          const base = (x) => x.split(/[\\/]/).pop();
          rows.push([base(p), base(nn), p]);
        }
        const body = window.CsvTable.formatRows(rows, ',').split('\n').join(String.fromCharCode(13, 10));
        const csv = String.fromCharCode(0xFEFF) + body + String.fromCharCode(13, 10);
        try {
          const out = await invoke(Channels.CHANNELS.DIALOG.SAVE, {
            defaultPath: 'rename-preview.csv',
            filters: [{ name: 'CSV', extensions: ['csv'] }]
          });
          if (!out || page.isConnected === false) return;
          await invoke(Channels.CHANNELS.FS.WRITE_TEXT, out, csv);
          if (page.isConnected !== false) toast(T('已导出：') + out, 'success');
        } catch (e) { if (page.isConnected !== false) toast(T('导出失败：') + window.api.errText(e), 'error'); }
      }

      async function detectConflicts(list) {
        const bad = new Set();
        if (!list.length) return bad;
        const targets = list.map((p, i) => newName(p, i));
        /* ① 组内重名：**所有**成员都标，不是只标后出现的 */
        const byLower = new Map();
        for (let i = 0; i < targets.length; i++) {
          const k = targets[i].toLowerCase();
          if (!byLower.has(k)) byLower.set(k, []);
          byLower.get(k).push(i);
        }
        for (const idxs of byLower.values()) {
          if (idxs.length > 1) for (const i of idxs) bad.add(i);
        }
        /* ② 磁盘上已存在（排除"就是自己"与"是本次的源"两种情况） */
        const srcLower = new Set(list.map((p) => p.toLowerCase()));
        const probes = [];
        for (let i = 0; i < targets.length; i++) {
          if (targets[i].toLowerCase() === list[i].toLowerCase()) continue;  // 纯大小写改名
          if (srcLower.has(targets[i].toLowerCase())) continue;              // 本次的源，会被腾出来
          probes.push({ i, path: targets[i] });
        }
        if (probes.length) {
          /* 一次批量 STAT_MULTI，不要把 N 次 IPC 串行发出去 */
          let stats = [];
          try { stats = await invoke(Channels.CHANNELS.FS.STAT_MULTI, probes.map((x) => x.path)); } catch (e) { stats = []; }
          const arr = Array.isArray(stats) ? stats : [];
          probes.forEach((x, k) => {
            if (arr[k]) bad.add(x.i);
          });
        }
        return bad;
      }

      let conflictIdx = new Set(), previewSeq = 0;
      /** @type {(n: number) => void} */ let syncApplyState = () => {};
      function setConflictCount(n) { try { syncApplyState(n); } catch (e) {} }
      async function buildPreview() {
        const myPrev = ++previewSeq; previewBox.innerHTML = '';
        if (!files.length) { previewBox.appendChild(div('empty-tip', T('请先添加文件'))); return; }
        if (useExif.checked) {
          previewBox.appendChild(div('field-hint', { style: { padding: '4px 2px' } }, T('正在读取拍摄时间…')));
          await ensureExifTimes();
          if (myPrev !== previewSeq || page.isConnected === false) return; previewBox.innerHTML = '';
        }
        if (!(await prepareRegex())) { if (myPrev !== previewSeq || page.isConnected === false) return; conflictIdx = new Set(); previewBox.appendChild(div('field-err', { style: { padding: '6px 2px' } }, T('正则替换未通过超时或语法检查，请修改规则后重试'))); setConflictCount(1); return; }
        const nextConflict = await detectConflicts(files); if (myPrev !== previewSeq || page.isConnected === false) return; conflictIdx = nextConflict;
        const table = renderTable({
          columns: [
            { key: 'old', title: T('原文件名'), render: r => div('mono', { style: { fontSize: '12px' } }, r.old.split(/[\\/]/).pop()) },
            { key: 'new', title: T('新文件名'), render: r => div('mono', { style: { fontSize: '12px', color: 'var(--primary-text)' } }, r.new.split(/[\\/]/).pop()) },
            { key: 'size', title: T('大小'), width: '90px', render: r => fmtBytes(r.size) },
            { key: 'conflict', title: T('状态'), width: '110px', render: r => r.conflict ? h('span', { class: 'tag tag-red' }, T('名称冲突')) : h('span', { class: 'tag tag-green' }, T('就绪')) }
          ],
          rows: files.map((p, i) => ({ old: p, new: newName(p, i), conflict: conflictIdx.has(i) })),
          rowKey: 'old'
        });
        previewBox.appendChild(table);
        if (conflictIdx.size) {
          previewBox.appendChild(div('field-err', { style: { padding: '6px 2px' } },
            window.ui.icon('alert'),
            h('span', null, conflictIdx.size + T(' 个文件的目标名会冲突（同名或磁盘上已存在），请调整命名规则后再执行'))));
        }
        setConflictCount(conflictIdx.size);
      }
      const checkRegexRule = () => {
        if (!(useRegex.checked && findIn.value)) return false;
        try { new RegExp(findIn.value, 'g'); const RW = /** @type {any} */ (window).RegexWorker; if (RW && RW.audit && RW.audit(findIn.value).length) { toast(T('这个正则可能造成灾难性回溯，可能卡死界面；请先改写再执行'), 'error'); return true; } } catch (e) { toast(T('替换规则里的正则无效：') + window.api.errText(e), 'error'); return true; }
        return false;
      };
      const applyBtn = btn(T('执行重命名'), 'btn-primary', guard(async () => {
        if (!files.length) return toast(T('请先添加文件'), 'warn');
        /* 正则替换在 newName 里静默吞错；执行前统一拦非法/灾难性回溯，给用户明确反馈。 */
        if (checkRegexRule()) return;
        if (useExif.checked) await ensureExifTimes();
        if (!(await prepareRegex())) return;
        const nowConflict = await detectConflicts(files); if (!canWriteOnPage(page, true)) return;
        if (nowConflict.size) {
          await alertBox(T('有 ') + nowConflict.size + T(' 个文件的目标名会冲突（同名或磁盘上已存在）。\n\n')
            + T('请调整命名规则（例如加序号、换前缀）后重试。\n')
            + T('为避免覆盖已存在的文件，本次没有执行任何重命名。'), T('无法执行重命名')).catch(() => {});
          await buildPreview();
          return;
        }
        if (!(await confirmBox({ title: T('执行重命名'), message: T('将对 {v0} 个文件执行重命名，确定继续？', { v0: files.length }) }))) return; if (!canWriteOnPage(page, true)) return;
        let ok = 0;
        const failures = [];
        const plan = files.map((p, i) => ({ from: p, to: newName(p, i) })).filter((x) => x.from !== x.to);
        const staged = [];   // { tmp, from, to }
        const REN_TS = Date.now();
        let tmpSeq = 0;
        const stagedReg = plan.map((x, i) => ({ tmp: '', from: x.from, to: x.to, seq: i + 1, done: false }));
        await invoke(Channels.CHANNELS.STORE.SET, 'renameStaged', stagedReg);
        applyBtn.disabled = true;
        prog.show();
        try {
          for (const item of plan) {
            tmpSeq++;
            const dir = window.PathText.dirname(item.from);
            const tmp = dir + '\\.hehe-ren-' + REN_TS + '-' + tmpSeq
              + (item.from.match(/\.[^.\\/]+$/)?.[0] || '');
            try {
              await invoke(Channels.CHANNELS.FS.RENAME, item.from, tmp, false);
            } catch (e) {
              failures.push({ from: item.from, to: item.to, err: window.api.errText(e) });
              continue;
            }
            staged.push({ tmp, from: item.from, to: item.to });
            const reg = stagedReg.find((x) => x.seq === tmpSeq);
            if (reg) reg.tmp = tmp;
            try { await invoke(Channels.CHANNELS.STORE.SET, 'renameStaged', stagedReg); } catch (e) {}
          }
          for (let i = 0; i < staged.length; i++) {
            const s = staged[i];
            prog.set((i + 1) / Math.max(1, staged.length) * 100);
            try {
              await invoke(Channels.CHANNELS.FS.RENAME, s.tmp, s.to, false);
              ok++;
              const reg = stagedReg.find((x) => x.tmp === s.tmp);
              if (reg) reg.done = true;
            } catch (e) {
              let restored = false;
              try {
                await invoke(Channels.CHANNELS.FS.RENAME, s.tmp, s.from, false);
                restored = true;
              } catch (e2) {
                failures.push({
                  from: s.from, to: s.to,
                  err: window.api.errText(e) + T('；且无法还原原名：') + window.api.errText(e2)
                    + T('（文件暂存为 ') + s.tmp + T('，可在本工具的重命名恢复里处理）'),
                });
              }
              const reg = stagedReg.find((x) => x.tmp === s.tmp);
              /* 只有还原成功才标 done（此时文件回到原名，登记可以清） */
              if (reg && restored) reg.done = true;
              /* 还原失败：reg 保持 done=false，tmp/from/to 原样保留 —— 恢复页能列出来 */
              if (restored) failures.push({ from: s.from, to: s.to, err: window.api.errText(e) });
            }
            try { await invoke(Channels.CHANNELS.STORE.SET, 'renameStaged', stagedReg); } catch (e) {}
          }
        } finally {
          prog.hide();
          try { syncApplyState(conflictIdx.size); } catch (e) { applyBtn.disabled = false; }
          try {
            const rest = stagedReg.filter((x) => x.tmp && !x.done);
            await invoke(Channels.CHANNELS.STORE.SET, 'renameStaged', rest);
          } catch (e) {}
        }
        // 失败原因必须可见（原来只进 console.error），否则用户只看到「失败 1」，
        // 不知道是哪个文件、为什么，也无法判断批量操作后的半成功状态。
        if (!(await finishBatchOnPage(page, ok, failures, () => alertBox(buildFailText(ok, failures), T('部分文件未能重命名')).catch(() => {})))) return;
        if (dirMode && dirInput.value) loadDirBtn.click(); else { picker.clear(); files = []; safePreview(); }
      }));
      syncApplyState = (n) => {
        const busy = n > 0;
        applyBtn.disabled = busy;
        applyBtn.title = busy ? T('存在名称冲突，请先调整命名规则') : '';
      };
      syncApplyState(conflictIdx.size);

      page.appendChild(div('card', div('card-title', T('选择文件')), picker.el,
        div('form-row', dirInput, pickDirBtn, loadDirBtn)));
      page.appendChild(div('card', div('card-title', T('重命名规则（可组合）')),
        div('form-row', h('span', { class: 'form-label' }, T('序号')), prefixIn, h('span', { class: 'field-hint' }, T('+ 序号')), startNum, suffixIn),
        div('form-row', h('span', { class: 'form-label' }, T('替换')), findIn, replIn, h('label', { class: 'field-hint' }, useRegex, T(' 正则'))),
        div('form-row', h('span', { class: 'form-label' }, T('时间')), h('label', { class: 'field-hint' }, useExif, T(' 按 EXIF 拍摄时间命名（读不到时用文件修改时间）'))),
        div('form-row', h('span', { class: 'form-label' }), h('span', { class: 'field-hint' },
          T('正则替换支持捕获组：用 $1 $2 引用第 1、2 个括号。例：IMG_(\\d+)_(.*) → $2-$1'))),
        div('form-row', h('span', { class: 'form-label' }, T('其他')), caseSel, extIn),
        div('form-row', btn(T('刷新预览'), 'btn-secondary btn-sm', safePreview),
          btn(T('导出预览 CSV'), 'btn-secondary btn-sm', exportCsv, 'download'), applyBtn, prog.el)));
      page.appendChild(div('card', div('card-title', T('预览')), previewBox));
      buildPreview();
    }
  });

  /* ---------- 批量改后缀 ---------- */
  register({ i18n: true,
    id: 'batch-ext', name: '批量改后缀', nameEn: 'Batch Rename Extension', module: MOD, icon: 'file',
    desc: '批量修改指定目录下文件的扩展名，支持仅匹配特定后缀', descEn: 'Change the extension of a whole folder of files at once',
    keywords: ['后缀', '扩展名', '批量'],
    render(page) {
      const dirInput = h('input', { class: 'input', placeholder: T('目录路径'), style: { flex: '1' } });
      const pickBtn = btn(T('选择目录'), 'btn-secondary btn-sm', async () => {
        try {
          const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
          if (d && d[0]) { dirInput.value = d[0]; }
        } catch (e) {
          if (dirInput.isConnected) toast(T('打开目录选择框失败：') + String((e && e.message) || e), 'error');
        }
      });
      const fromIn = h('input', { class: 'input input-sm', placeholder: T('原后缀，如 txt（留空=全部）'), style: { width: '200px' } });
      const toIn = h('input', { class: 'input input-sm', placeholder: T('新后缀，如 md'), style: { width: '140px' } });
      const recursive = h('input', { type: 'checkbox', class: 'checkbox' });
      const previewBox = div('');
      let plan = [], scanBusy = false, scanSeq = 0, scanSnap = null, applyBtn = null;
      const scanBtn = btn(T('扫描预览'), 'btn-secondary', async () => {
        if (scanBusy) return;
        previewBox.innerHTML = ''; plan = []; scanSnap = null;
        const dir = dirInput.value.trim(), to = toIn.value.trim().replace(/^\./, '');
        if (!dir || !to) return toast(T('请填写目录与新后缀'), 'warn');
        // 新后缀必须是纯扩展名：允许含 . / : 等会让目标路径指向别的目录甚至别的盘
        if (/[\\/:*?"<>|]/.test(to) || /\s/.test(to)) return toast(T('新后缀不能包含 \\ / : * ? " < > | 或空格'), 'warn');
        const from = fromIn.value.trim().replace(/^\./, '').toLowerCase(), rec = recursive.checked;
        const runToken = ++scanSeq; scanBusy = true; scanBtn.disabled = true; applyBtn.disabled = true;
        /* 扫描结果先放局部数组：中途离页或异常不会把半份计划留在 plan 里，保活返回后误改未预览文件。 */
        const alive = () => page.isConnected !== false && runToken === scanSeq;
        try {
          const list = await collectFiles(dir, rec, alive);
          const nextPlan = buildRenamePlan(list, from, to, alive);
          if (!nextPlan) return;
          plan = nextPlan; scanSnap = { dir, from, to, rec };
          if (!plan.length) { previewBox.appendChild(div('empty-tip', T('没有匹配的文件'))); return; }
          previewBox.appendChild(renderTable({
            columns: [{ key: 'path', title: T('文件'), render: r => div('mono', { style: { fontSize: '12px' } }, r.path) },
              { key: 'newPath', title: T('改为'), render: r => div('mono', { style: { fontSize: '12px', color: 'var(--primary-text)' } }, r.newPath) }],
            rows: plan.slice(0, 200)
          }));
          if (plan.length > 200) previewBox.appendChild(div('field-hint', T('…共 {v0} 个文件', { v0: plan.length })));
        } catch (e) { if (!alive()) return; return toast(window.api.errText(e), 'error'); } finally {
          if (runToken === scanSeq) { scanBusy = false; scanBtn.disabled = false; applyBtn.disabled = false; if (page.isConnected === false) { plan = []; scanSnap = null; previewBox.innerHTML = ''; } }
        }
      });
      applyBtn = btn(T('执行修改'), 'btn-primary', guard(async () => {
        if (scanBusy) return toast(T('正在扫描，请稍候'), 'warn');
        if (!plan.length) return toast(T('请先扫描'), 'warn');
        const curDir = dirInput.value.trim(), curTo = toIn.value.trim().replace(/^\./, ''), curFrom = fromIn.value.trim().replace(/^\./, '').toLowerCase();
        if (!snapMatches(scanSnap, curDir, curFrom, curTo, recursive.checked)) {
          return toast(T('目录或规则已变更，请重新扫描预览后再执行'), 'warn');
        }
        if (!(await confirmBox({ title: T('批量改后缀'), message: T('将修改 {v0} 个文件的扩展名，确定继续？', { v0: plan.length }) }))) return; if (!canWriteOnPage(page, true)) return;
        /* 防重入：执行期间禁用两按钮，避免拿过期 plan 再改一轮，或边改名边重扫。 */
        applyBtn.disabled = true; scanBtn.disabled = true;
        let ok = 0;
        const failures = [];
        try {
          await runLimited(plan, 4, async (p) => {
            try { await invoke(Channels.CHANNELS.FS.RENAME, p.path, p.newPath); ok++; }
            catch (e) { failures.push({ from: p.path, to: p.newPath, err: window.api.errText(e) }); }
          }, () => !canWriteOnPage(page, true));
          // 失败明细必须列出来，否则用户不知道半成功状态该怎么处理。
          if (!(await finishBatchOnPage(page, ok, failures, () => alertBox(buildFailText(ok, failures), T('部分文件未能修改')).catch(() => {})))) return;
          scanBtn.click();
        } finally {
          applyBtn.disabled = false; scanBtn.disabled = false;
        }
      }));
      page.appendChild(div('card', div('card-title', T('目标目录')), div('form-row', dirInput, pickBtn),
        div('form-row', h('span', { class: 'form-label' }, T('规则')), fromIn, h('span', null, '→'), toIn,
          h('label', { class: 'field-hint' }, recursive, T(' 包含子目录'))),
        div('form-row', scanBtn, applyBtn)));
      page.appendChild(div('card', div('card-title', T('预览')), previewBox));
    }
  });

  /* ---------- 文件加密解密 ---------- */
  register({ i18n: true,
    id: 'file-crypt', name: '文件加密解密', nameEn: 'Encrypt / Decrypt', module: MOD, icon: 'lock',
    desc: 'AES-256-GCM 本地认证加密，密码经 scrypt 派生，兼容旧版文件解密', descEn: 'Authenticated AES-256-GCM encryption with legacy file decryption',
    keywords: ['加密', '解密', 'aes', '密码'],
    render(page) {
      let mode = 'encrypt';
      let filePath = null;
      const picker = filePicker({
        text: T('选择或拖入要加密/解密的文件'),
        single: true,
        emptyText: T('还没有选择文件'),
        onChange: (items) => { filePath = items.length ? items[0].path : null; }
      });
      const pwdIn = h('input', { type: 'password', class: 'input', placeholder: T('设置密码（加密）或输入密码（解密）'), style: { flex: '1' } });
      const status = h('div', { class: 'field-hint' }, '');
      const prog = progressEl(); prog.hide();
      async function run() {
        if (!filePath) return toast(T('请先选择文件'), 'warn');
        if (!pwdIn.value) return toast(T('请输入密码'), 'warn');
        const srcPath = filePath, pwd = pwdIn.value;
        const outDefault = mode === 'encrypt' ? srcPath + '.hehe' : srcPath.replace(/\.hehe$/, '') + '.dec';
        let out;
        try { out = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: outDefault }); }
        catch (e) { if (status.isConnected) toast(T('打开保存框失败：') + String((e && e.message) || e), 'error'); return; }
        if (!canWriteOnPage(page, out)) return; prog.show();
        const unsub = window.api.on('job:progress', (d) => { if (d.kind === 'crypt' && d.file === srcPath) prog.set(d.total > 0 ? d.done / d.total * 100 : 0); });
        try {
          const ch = mode === 'encrypt' ? Channels.CHANNELS.FS.ENCRYPT_FILE : Channels.CHANNELS.FS.DECRYPT_FILE;
          const r = await invoke(ch, srcPath, out, pwd);
          status.innerHTML = T('<span class="status-ok">✓ 完成</span> 输出：{v0}（{v1}）', { v0: escapeHtml(r.outPath), v1: fmtBytes(r.size) });
          S.set(status, 'done'); if (r.legacy) status.appendChild(div('field-hint', T('旧版文件未提供完整性认证，请核对解密结果；重新加密可升级为认证加密格式。')));
          if (page.isConnected !== false) toast(mode === 'encrypt' ? T('加密完成') : T('解密完成'), 'success');
        } catch (e) {
          status.innerHTML = `<span class="status-err">✗ ${escapeHtml(window.api.errText(e))}</span>`; S.set(status, 'error');
          if (page.isConnected !== false) toast(window.api.errText(e), 'error');
        } finally { prog.hide(); unsub(); }
      }
      const runGuarded = guard(run);
      const encBtn = btn(T('加密模式'), 'btn-sm btn-primary', () => setMode('encrypt'), 'lock');
      const decBtn = btn(T('解密模式'), 'btn-sm btn-secondary', () => setMode('decrypt'), 'unlock');
      encBtn.classList.add('btn-seg'); decBtn.classList.add('btn-seg');
      // 主按钮必须提升为变量：原来在 appendChild 里用 btn(...) 一次性渲染，
      // 文案被写死成「开始加密」，切到解密模式后按钮仍显示「开始加密」，
      // 实际执行的是解密 —— 文案与动作相反，属于危险的误导。
      const mainBtn = btn(T('开始加密'), 'btn-primary', () => runGuarded());
      function setMode(m) {
        mode = m;
        encBtn.className = 'btn btn-sm btn-seg ' + (m === 'encrypt' ? 'btn-primary' : 'btn-secondary');
        decBtn.className = 'btn btn-sm btn-seg ' + (m === 'decrypt' ? 'btn-primary' : 'btn-secondary');
        mainBtn.textContent = m === 'encrypt' ? T('开始加密') : T('开始解密');
      }
      page.appendChild(div('card', div('card-title', T('选择文件'), encBtn, ' ', decBtn), picker.el));
      page.appendChild(div('card', div('card-title', T('密码')),
        div('form-row', pwdIn, mainBtn),
        prog.el, status));
    }
  });

  /* ---------- 文件分割与合并 ---------- */
  register({ i18n: true,
    id: 'file-split', name: '文件分割合并', nameEn: 'Split & Merge', module: MOD, icon: 'scissors',
    desc: '大文件按大小拆分为分片，支持清单合并还原', descEn: 'Split large files into parts and merge them back exactly',
    keywords: ['分割', '合并', '分片', '拆分'],
    render(page) {
      /* eslint-disable-next-line no-unused-vars -- tab 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。 */
      let tab = 'split';
      const sp = div(''), mg = div('');
      const tabBtn1 = btn(T('分割文件'), 'btn-sm btn-primary', () => switchT('split'));
      const tabBtn2 = btn(T('合并分片'), 'btn-sm btn-secondary', () => switchT('merge'));
      tabBtn1.classList.add('btn-seg'); tabBtn2.classList.add('btn-seg');
      function switchT(t) {
        tab = t;
        sp.style.display = t === 'split' ? '' : 'none';
        mg.style.display = t === 'merge' ? '' : 'none';
        tabBtn1.className = 'btn btn-sm btn-seg ' + (t === 'split' ? 'btn-primary' : 'btn-secondary');
        tabBtn2.className = 'btn btn-sm btn-seg ' + (t === 'merge' ? 'btn-primary' : 'btn-secondary');
      }
      // 必须初始化一次：两个面板创建时都没设 display:none，只靠点击页签调用 switchT 的话，
      // 直接打开本工具时「分割」和「合并」两张卡片会同时铺在首屏。
      switchT('split');

      /* split */
      let spFile = null;
      const spPicker = filePicker({
        text: T('选择要分割的文件'),
        single: true,
        emptyText: T('还没有选择文件'),
        onChange: (items) => { spFile = items.length ? items[0].path : null; }
      });
      const sizeIn = h('input', { class: 'input input-sm', type: 'number', value: '10', style: { width: '90px' } });
      const spProg = progressEl(); spProg.hide();
      const spStatus = div('field-hint', '');
      page.appendChild(div('card', div('card-title', T('模式'), tabBtn1, ' ', tabBtn2)));
      sp.appendChild(div('card', div('card-title', T('分割')), spPicker.el,
        div('form-row', h('span', { class: 'form-label' }, T('每片大小')), sizeIn, h('span', { class: 'field-hint' }, 'MB'),
          btn(T('开始分割'), 'btn-primary', window.ui.guard(async () => {
            if (!spFile) return toast(T('请先选择文件'), 'warn');
            const mbRaw = parseFloat(sizeIn.value);
            if (!Number.isFinite(mbRaw) || mbRaw <= 0) {
              return toast(T('分片大小必须是大于 0 的数字（单位 MB）'), 'warn');
            }
            const chunkMB = Math.max(1, Math.floor(mbRaw));
            const outDir = spFile + '.parts';
            spProg.show(); spStatus.textContent = '';
            const unsub = window.api.on('job:progress', (d) => { if (d.kind === 'split' && d.file === spFile) spProg.set(d.total > 0 ? d.done / d.total * 100 : 0); });
            try {
              const r = await invoke(Channels.CHANNELS.FS.SPLIT_FILE, spFile, chunkMB, outDir);
              spStatus.innerHTML = T('<span class="status-ok">✓ 分割完成</span>：{v0} 个分片（每片 {v1} MB），输出目录 {v2}', { v0: r.parts, v1: chunkMB, v2: escapeHtml(r.outDir) });
              if (page.isConnected !== false) toast(T('分割完成'), 'success');
            } catch (e) { spStatus.innerHTML = `<span class="status-err">✗ ${escapeHtml(window.api.errText(e))}</span>`; }
            finally { spProg.hide(); unsub(); }
          }))),
        spProg.el, spStatus));
      page.appendChild(sp);

      /* merge */
      let mgFile = null;
      const mgPicker = filePicker({
        text: T('选择任一分片（.part001）或清单文件（.manifest.hehe.json）'),
        single: true,
        emptyText: T('还没有选择分片'),
        onChange: (items) => { mgFile = items.length ? items[0].path : null; }
      });
      const mgProg = progressEl(); mgProg.hide();
      const mgStatus = div('field-hint', '');
      mg.appendChild(div('card', div('card-title', T('合并')), mgPicker.el,
        div('form-row', btn(T('开始合并'), 'btn-primary', window.ui.guard(async () => {
          if (!mgFile) return toast(T('请先选择分片'), 'warn');
          mgProg.show(); mgStatus.textContent = '';
          // 只认「合并」自己的进度事件：hash/split/加密共用 job:progress，不过滤会被别的任务串扰
          let mergeId = null;
          const unsub = window.api.on('job:progress', (d) => {
            if (d.kind !== 'merge' || !d.id) return;
            if (!mergeId) mergeId = d.id;
            else if (d.id !== mergeId) return;
            mgProg.set(d.total ? d.done / d.total * 100 : 0);
          });
          try {
            const r = await invoke(Channels.CHANNELS.FS.MERGE_PARTS, mgFile);
            mgStatus.innerHTML = T('<span class="status-ok">✓ 合并完成</span>：{v0}（{v1}，{v2} 片）', { v0: escapeHtml(r.outPath), v1: fmtBytes(r.size), v2: r.parts });
            if (page.isConnected !== false) toast(T('合并完成'), 'success');
          } catch (e) { mgStatus.innerHTML = `<span class="status-err">✗ ${escapeHtml(window.api.errText(e))}</span>`; }
          finally { mgProg.hide(); unsub(); }
        }))),
        mgProg.el, mgStatus));
      page.appendChild(mg);
    }
  });

  /* ---------- 重复文件查找 ---------- */
  register({ i18n: true,
    id: 'dedupe', name: '重复文件查找', nameEn: 'Duplicate Finder', module: MOD, icon: 'copy',
    desc: '按内容 MD5 / 名称 / 大小扫描重复文件，支持批量删除', descEn: 'Find duplicate files by hash and remove the extra copies safely',
    keywords: ['重复', '查重', 'dedupe', 'md5'],
    render(page) {
      const dirInput = h('input', { class: 'input', placeholder: T('要扫描的目录'), style: { flex: '1' } });
      const pickBtn = btn(T('选择目录'), 'btn-secondary btn-sm', async () => {
        try {
          const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
          if (d && d[0]) { dirInput.value = d[0]; }
        } catch (e) {
          if (dirInput.isConnected) toast(T('打开目录选择框失败：') + String((e && e.message) || e), 'error');
        }
      });
      const modeSel = h('select', { class: 'select input-sm' },
        h('option', { value: 'content' }, T('按内容（MD5，准确）')),
        h('option', { value: 'name' }, T('按文件名（快速）')),
        h('option', { value: 'size' }, T('按大小（快速）')));
      const status = div('field-hint', '');
      const resultBox = div('');
      let groups = [];
      /* 本轮扫描实际使用的模式快照：展示/默认勾选/确认文案都按它判断。 */
      let scannedMode = '';
      let dedupeBusy = false;
      let dedupeSeq = 0;
      /* 主进程 DEDUPE 生成的 job id，从 job:progress 里认领；「停止」靠它杀任务。 */
      let dedupeJobId = null, dedupeUnsub = null;
      const scanBtn = btn(T('开始扫描'), 'btn-primary', async () => {
        if (dedupeBusy) return; // 双击/回车+点击会并发两次扫描并互相覆盖进度与结果
        dedupeBusy = true;
        const mySeq = ++dedupeSeq;
        scanBtn.disabled = true;
        stopDedupeBtn.disabled = false;
        dedupeJobId = null;
        const dir = dirInput.value.trim();
        if (!dir) { dedupeBusy = false; scanBtn.disabled = false; stopDedupeBtn.disabled = true; return toast(T('请先选择目录'), 'warn'); }
        scannedMode = modeSel.value;
        modeSel.disabled = true;
        resultBox.innerHTML = ''; S.set(status, 'running', T('扫描中…'));
        const unsub = dedupeUnsub = window.api.on('job:progress', (d) => {
          if (mySeq !== dedupeSeq) return;
          if (d.kind === 'dedupe') {
            if (d.id) dedupeJobId = d.id;
            S.set(status, 'running', d.phase === 'hash'
              ? T('已扫描 {v0} 个文件，正在比对内容… 已比对 {v1} 个', { v0: d.files || 0, v1: d.hashed || 0 })
              : T('扫描中… 已检查 {v0} 个文件', { v0: d.files || 0 }));
          }
        });
        try {
          const r = await invoke(Channels.CHANNELS.FS.DEDUPE, dir, { mode: modeSel.value });
          if (mySeq !== dedupeSeq) return;
          groups = r.groups;
          status.innerHTML = groups.length
            ? T('发现 <b>{v0}</b> 组重复文件，可释放 <b>{v1}</b>', { v0: groups.length, v1: fmtBytes(r.totalWasted) })
            : T('未发现重复文件 ✓'); S.set(status, 'done');
          renderGroups();
        } catch (e) { if (mySeq === dedupeSeq) S.set(status, 'error', '✗ ' + window.api.errText(e)); }
        finally { try { unsub(); } catch (err) {} if (dedupeUnsub === unsub) dedupeUnsub = null; if (mySeq === dedupeSeq) { dedupeBusy = false; modeSel.disabled = false; scanBtn.disabled = false; stopDedupeBtn.disabled = true; dedupeJobId = null; } }
      });
      /* 【大目录必须能中止】查重逐个算 MD5 要几分钟；停止与离页共用 stopDedupe：作废本轮、退订、杀主进程任务、复位界面。 */
      function stopDedupe(state, text) {
        if (!dedupeBusy) return null;
        dedupeSeq++; dedupeBusy = false; modeSel.disabled = false; scanBtn.disabled = false; stopDedupeBtn.disabled = true;
        const jid = dedupeJobId; dedupeJobId = null;
        if (dedupeUnsub) { try { dedupeUnsub(); } catch (err) {} dedupeUnsub = null; }
        S.set(status, state, text); return jid;
      }
      const stopDedupeBtn = btn(T('停止'), 'btn-danger-plain', async () => {
        const jid = stopDedupe('cancelled', T('已停止扫描'));
        if (jid) { try { await invoke(Channels.CHANNELS.JOB.KILL, jid); } catch (e) { /* 任务可能刚好自己结束 */ } }
      });
      stopDedupeBtn.disabled = true;
      const killDedupe = (state, text) => { const jid = stopDedupe(state, text); if (jid) { try { invoke(Channels.CHANNELS.JOB.KILL, jid).catch(() => {}); } catch (e) {} } };
      if (window.registerPageLifecycle) window.registerPageLifecycle('dedupe', { onLeave: () => killDedupe('left', T('已离开页面，扫描已停止')) });
      else if (window.App.onCleanup) window.App.onCleanup(() => killDedupe('left', T('已离开页面，扫描已停止')));
      if (window.App.onEnter) window.App.onEnter(() => { try { if (S.get(status) === 'left') S.clear(status); } catch (e) {} });
      const isWeakMode = () => scannedMode === 'size' || scannedMode === 'name';
      const scannedModeLabel = () => (scannedMode === 'size' ? T('大小') : T('文件名'));
      modeSel.addEventListener('change', () => {
        /* 换匹配方式后旧结果不再对应当前选择，清空避免误删；需要重新扫描。 */
        if (dedupeBusy) return;
        groups = []; scannedMode = ''; resultBox.innerHTML = ''; try { S.clear(status); } catch (e) {}
      });
      function renderGroups() {
        resultBox.innerHTML = '';
        if (isWeakMode()) {
          const warn = div('card');
          warn.style.padding = '12px';
          warn.style.border = '1px solid var(--warning)';
          warn.style.background = 'color-mix(in srgb, var(--warning) 8%, transparent)';
          warn.appendChild(div('', { style: { fontWeight: 600, marginBottom: '6px' } },
            T('⚠ 当前是「按') + scannedModeLabel() + T('」匹配，内容可能不一样')));
          warn.appendChild(div('field-hint', null,
            T('同大小或同名的文件很可能是完全不同的内容。请逐个确认后再手动勾选要删除的文件；') +
            T('本模式下不会提供一键删除，也不会默认勾选任何文件。想准确定位重复文件请用「按内容（MD5）」。')));
          resultBox.appendChild(warn);
        }
        for (const [gi, g] of groups.entries()) {
          const card = div('card');
          card.style.padding = '14px';
          card.style.border = '1px solid var(--border)';
          const head = div('form-row',
            h('span', { class: 'tag tag-blue' }, T('组 {v0}', { v0: gi + 1 })),
            h('span', { class: 'field-hint' }, T('{v0} 个文件 · 浪费 {v1}', { v0: g.files.length, v1: fmtBytes(g.waste != null ? g.waste : g.size * (g.files.length - 1)) })));
          // 一键删只在「按内容」这种确定性匹配下提供
          if (!isWeakMode()) {
            head.appendChild(h('span', { style: { marginLeft: 'auto' } },
              btn(T('保留第一个，删除其余'), 'btn-sm btn-danger-plain', guardedDelete(() => deleteIn(g, 0)))));
          }
          card.appendChild(head);
          const checks = [];
          g.files.forEach((f, fi) => {
            const cb = h('input', { type: 'checkbox', class: 'checkbox' });
            // 弱匹配模式下不默认勾选（用户必须自己确认）
            cb.checked = isWeakMode() ? false : fi > 0;
            checks.push(cb);
            card.appendChild(div('form-row', cb,
              h('span', { class: 'mono', style: { flex: '1', fontSize: '12px', userSelect: 'text', wordBreak: 'break-all' } }, f),
              btn(T('打开位置'), 'btn-sm btn-text', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, f)
        /* 文件可能已被重命名/删除：失败要说话，否则点了「打开位置」毫无反应 */
        .catch((e) => toast(T('无法打开所在位置：') + window.api.errText(e), 'error')))));
          });
          card.appendChild(div('form-row', btn(T('删除勾选文件'), 'btn-sm btn-danger', guardedDelete(async () => {
            const selected = g.files.filter((_, i) => checks[i].checked);
            if (!selected.length) return toast(T('未勾选任何文件'), 'warn');
            if (selected.length === g.files.length) return toast(T('至少保留一个文件'), 'warn');
            const extra = isWeakMode()
              ? T('\n\n注意：当前是「按') + scannedModeLabel() + T('」匹配，这些文件的内容可能并不相同，删除后无法恢复。')
              : '';
            if (!(await confirmBox({ title: T('删除重复文件'), message: T('将永久删除 {v0} 个文件（不进回收站），确定？{v1}', { v0: selected.length, v1: extra }), danger: true, okText: T('删除') }))) return;
            await runDelete(selected);
          }))));
          resultBox.appendChild(card);
        }
      }
      /* 删除防重入 + 进度 + 汇总 toast：实现在 lib/dedupe-delete.js（棘轮 1554 行不能再加逻辑） */
      const DD = window.DedupeDelete, deleteState = { busy: false };
      const guardedDelete = (fn) => DD.makeGuarded(deleteState, fn);
      async function runDelete(files) {
        const r = await DD.deleteFiles({ invoke, channel: Channels.CHANNELS.FS.DELETE, files, label: T('删除'), statusEl: status, toast });
        if (r.ok > 0) setTimeout(() => { try { scanBtn.click(); } catch (e) {} }, 0);
      }
      async function deleteIn(g, keepIdx) {
        const del = g.files.filter((_, i) => i !== keepIdx);
        /* 与上面「删除勾选文件」同一口径：FS.DELETE 是永久删除、不进回收站。 */
        if (!(await confirmBox({ title: T('删除重复文件'), message: T('保留第一个，永久删除其余 {v0} 个文件（不进回收站），确定？', { v0: del.length }), danger: true, okText: T('删除') }))) return;
        await runDelete(del);
      }
      page.appendChild(div('card', div('card-title', T('扫描设置')),
        div('form-row', dirInput, pickBtn),
        div('form-row', h('span', { class: 'form-label' }, T('方式')), modeSel, scanBtn, ' ', stopDedupeBtn),
        status));
      page.appendChild(resultBox);
    }
  });
  /* ---------- 全局文件搜索（Everything 式） ---------- */
  register({ i18n: true,
    id: 'global-search', name: '全局文件搜索', nameEn: 'Global Search', module: MOD, icon: 'search',
    desc: 'Everything 式全盘秒搜：NTFS 索引（管理员）/ es.exe / 快速扫描 三引擎', descEn: 'Search files across the whole disk instantly, Everything style',
    keywords: ['everything', '搜索', '文件', '全盘', '查找', '秒搜'],
    render(page) {
      const envLine = div('field-hint', T('检测环境中…'));
      const volRow = div('form-row', { style: { flexWrap: 'wrap' } });
      const hint = div('field-hint', T('「建索引」按 Everything 原理读取 NTFS USN 日志（需以管理员身份运行核核工具箱），建好后全盘即输即搜；若安装了 Everything 且有 es.exe 会自动优先使用；无管理员权限可用「快速扫描」逐层遍历（较慢，结果实时流出）。'));
      const inBox = h('input', { class: 'input', placeholder: T('输入文件名关键词，即输即搜…'), style: { flex: '1' } });
      const rootSel = h('select', { class: 'select input-sm', style: { width: '110px' } });
      const limitSel = h('select', { class: 'select input-sm' },
        h('option', { value: '100' }, T('100 条')), h('option', { value: '300', selected: true }, T('300 条')), h('option', { value: '1000' }, T('1000 条')));
      const engTag = h('span', { class: 'tag tag-gray' }, T('就绪'));
      const statsLine = h('span', { class: 'field-hint' }, '');
      const listBox = div('card-slot');
      const quickBtn = btn(T('快速扫描（无需管理员）'), 'btn-secondary btn-sm', startQuick, 'folder');
      let env = null, builtInfo = {}, searchTimer = /** @type {any} */ (0), quickJob = null, quickUnsub = null, seq = 0;
      let quickRunSeq = 0;
      async function refreshEnv() {
        env = await invoke(Channels.CHANNELS.SEARCH.ENV).catch(() => null);
        builtInfo = (await invoke(Channels.CHANNELS.SEARCH.INDEX_STATUS).catch(() => ({}))) || {};
        if (envLine.isConnected === false) return; envLine.innerHTML = '';
        if (!env) { envLine.appendChild(div('field-err', T('环境检测失败'))); return; }
        envLine.appendChild(h('span', { class: 'tag ' + (env.admin ? 'tag-green' : 'tag-orange') }, env.admin ? T('管理员权限 ✓') : T('无管理员权限')));
        envLine.appendChild(h('span', { class: 'tag ' + (env.es ? 'tag-green' : 'tag-gray') }, env.es ? T('es.exe ✓（优先使用）') : T('es.exe 未检测到')));
        const idxCount = Object.keys(builtInfo).length;
        envLine.appendChild(h('span', { class: 'tag ' + (idxCount ? 'tag-blue' : 'tag-gray') }, idxCount ? T('已建索引 {v0} 个分区', { v0: idxCount }) : T('未建索引')));
        const prevRoot = rootSel.value;
        rootSel.innerHTML = '';
        (env.volumes || []).forEach((v, i) => rootSel.appendChild(h('option', {
          value: v.drive + '\\',
          selected: prevRoot ? (v.drive + '\\') === prevRoot : i === 0,
        }, v.drive)));
        renderVols();
      }
      function renderVols() {
        volRow.innerHTML = '';
        if (!env) return;
        for (const v of (env.volumes || [])) {
          const info = builtInfo[v.drive];
          const gb = v.size ? (v.size / 1073741824).toFixed(0) + 'GB' : '';
          const label = (info ? T('重建 ') : T('建索引 ')) + v.drive + (gb ? `（${gb}）` : '') + (info ? T(' · {v0} 项', { v0: info.count.toLocaleString() }) : '');
          /* 建索引后按钮会由主按钮变次按钮；加 btn-seg 锁高，避免 30→28px 行高跳动。 */
          volRow.appendChild(btn(label, 'btn-sm btn-seg ' + (info ? 'btn-secondary' : 'btn-primary'), () => buildIndex(v.drive)));
        }
        if (Object.keys(builtInfo).length) volRow.appendChild(btn(T('清空索引'), 'btn-sm btn-text', async () => {
          try { await invoke(Channels.CHANNELS.SEARCH.FREE); if (envLine.isConnected === false) return; builtInfo = {}; await refreshEnv(); toast(T('已释放索引内存'), 'success'); } catch (e) { if (envLine.isConnected === false) return; toast(window.api.errText(e), 'error'); }
        }));
      }
      let building = false; // 防止并发双建索引互相干扰
      async function buildIndex(drive) {
        if (building) return toast(T('正在构建索引，请稍候'), 'warn');
        building = true;
        const alive = () => engTag.isConnected !== false;
        engTag.textContent = T('构建索引中…'); engTag.className = 'tag tag-orange';
        statsLine.textContent = T('正在读取 NTFS 索引…');
        try {
          const r = await invoke(Channels.CHANNELS.SEARCH.BUILD, drive); if (!alive()) return; toast(T('索引完成：{v0} 项', { v0: r.count.toLocaleString() }), 'success');
        } catch (e) { if (!alive()) return; statsLine.textContent = '✗ ' + window.api.errText(e); toast(window.api.errText(e), 'error'); } finally { building = false; }
        if (!alive()) return;
        engTag.textContent = T('就绪'); engTag.className = 'tag tag-gray'; await refreshEnv();
        if (!alive()) return;
        doSearch();
      }
      function schedule() { clearTimeout(searchTimer); searchTimer = setTimeout(doSearch, 200); }
      function stopQuick() {
        clearTimeout(searchTimer);
        if (quickJob) { invoke(Channels.CHANNELS.JOB.KILL, quickJob).catch(() => {}); quickJob = null; }
        if (quickUnsub) { try { quickUnsub(); } catch (e) {} quickUnsub = null; }
        try { quickStopBtn.disabled = true; } catch (e) {}
      }
      const quickStopBtn = btn(T('停止'), 'btn-sm btn-danger-plain', () => {
        quickRunSeq++;            // 在飞的这趟作废：它返回的 job 会被自己杀掉
        stopQuick();
        engTag.textContent = T('就绪'); engTag.className = 'tag tag-gray';
        statsLine.textContent = T('已停止快速扫描（已找到的结果保留）');
      }, 'square');
      quickStopBtn.disabled = true;
      async function doSearch() {
        const mySeq = ++seq; quickRunSeq++; stopQuick();
        resTbody = null; listBox.innerHTML = '';
        statsLine.textContent = '';
        const q = inBox.value.trim();
        if (!q) { engTag.textContent = T('就绪'); engTag.className = 'tag tag-gray'; return; }
        const engine = env && env.es ? 'es' : (Object.keys(builtInfo).length ? 'mft' : null);
        if (!engine) {
          engTag.textContent = T('无可用引擎'); engTag.className = 'tag tag-orange';
          listBox.appendChild(div('empty-tip', T('还没有可用的索引引擎，任选一种：点「建索引」（需管理员权限，最快）、安装 Everything 后用 es.exe，或直接用「快速扫描」（较慢但无需权限）')));
          return;
        }
        engTag.textContent = engine === 'es' ? T('引擎：Everything(es.exe)') : T('引擎：NTFS 索引');
        engTag.className = 'tag tag-blue';
        try {
          const r = engine === 'es' ? await invoke(Channels.CHANNELS.SEARCH.ES, { q, limit: +limitSel.value })
            : await invoke(Channels.CHANNELS.SEARCH.QUERY, { q, limit: +limitSel.value, stat: true });
          if (mySeq !== seq) return;
          renderRows(r.rows, false);
          statsLine.textContent = T('{v0} 条 · {v1}ms', { v0: r.rows.length, v1: r.ms });
        } catch (e) {
          if (mySeq !== seq) return;
          engTag.textContent = T('出错'); engTag.className = 'tag tag-red';
          listBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
        }
      }
      // 持久单表：流式批次只追加行，不重复表头
      let resTbody = null;
      const COLS = [
        { title: T('文件名'), render: (td, r) => td.appendChild(h('span', { class: 'mono', style: { wordBreak: 'break-all' } }, r.name + (r.dir ? ' /' : ''))) },
        { title: T('大小'), w: '90px', render: (td, r) => td.append(r.dir ? T('目录') : (r.size != null ? fmtBytes(r.size) : '-')) },
        { title: T('完整路径'), render: (td, r) => td.appendChild(h('span', { class: 'field-hint', style: { wordBreak: 'break-all', fontSize: '11px' } }, r.path)) },
        { title: T('操作'), w: '180px', render: (td, r) => {
          td.appendChild(btn(T('打开'), 'btn-sm btn-text', () => invoke(Channels.CHANNELS.FS.OPEN_PATH, r.path).catch(e2 => toast(window.api.errText(e2), 'error'))));
          td.appendChild(btn(T('位置'), 'btn-sm btn-text', () => invoke(Channels.CHANNELS.FS.SHOW_ITEM, r.path)
            .catch((e) => toast(T('无法打开所在位置：') + window.api.errText(e), 'error'))));
          td.appendChild(btn(T('复制路径'), 'btn-sm btn-text', () => copyText(r.path)));
        } }
      ];
      function renderRows(rows, append) {
        if (!append) { resTbody = null; }
        if (!rows.length && !append) { listBox.appendChild(div('empty-tip', T('没有匹配的文件'))); return; }
        if (resTbody && typeof resTbody.isConnected === 'boolean' && !resTbody.isConnected) resTbody = null;
        if (!resTbody) {
          const table = h('table', { class: 'table' });
          const thead = h('thead', h('tr', null, ...COLS.map(c => h('th', { scope: 'col', style: c.w ? { width: c.w } : null }, c.title))));
          resTbody = h('tbody');
          table.appendChild(thead); table.appendChild(resTbody);
          const wrap = div('table-scroll'); wrap.appendChild(table);
          listBox.appendChild(wrap);
        }
        for (const r of rows) {
          const tr = h('tr');
          for (const c of COLS) { const td = h('td'); c.render(td, r); tr.appendChild(td); }
          resTbody.appendChild(tr);
        }
      }
      function startQuick() {
        const q = inBox.value.trim();
        if (!q) return toast(T('请先输入关键词'), 'warn');
        const root = rootSel.value || (env && env.volumes && env.volumes[0] ? env.volumes[0].drive + '\\' : '');
        if (!root) return toast(T('未找到可扫描的分区'), 'warn');
        clearTimeout(searchTimer); seq++;
        stopQuick();
        const runToken = ++quickRunSeq;
        quickStopBtn.disabled = false;
        /* 清空结果区同时丢弃旧 tbody，否则第二次流式行会追加到已脱离 DOM 的旧表。 */
        resTbody = null;
        listBox.innerHTML = ''; statsLine.textContent = T('正在扫描…');
        engTag.textContent = T('快速扫描中'); engTag.className = 'tag tag-orange';
        let rowCount = 0;
        quickUnsub = window.JobPrefix.subscribe('qs', (d) => {
          try {
            const j = JSON.parse(d.data);
            if (j.rows && j.rows.length) { rowCount += j.rows.length; renderRows(j.rows, true); statsLine.textContent = T('已找到 {v0} 条（扫描中…）', { v0: rowCount }); }
            else if (j.scanned != null && !j.done) statsLine.textContent = T('已扫描 {v0} 项…', { v0: j.scanned.toLocaleString() });
            if (j.done) {
              quickStopBtn.disabled = true;
              engTag.textContent = T('就绪'); engTag.className = 'tag tag-gray';
              statsLine.textContent = j.error ? ('✗ ' + j.error) : T('完成：找到 {v0} 条 · 扫描 {v1} 项 · {v2}ms{v3}', { v0: j.matched, v1: (j.scanned || 0).toLocaleString(), v2: j.ms, v3: j.canceled ? T('（已停止）') : '' });
              quickJob = null;
            }
          } catch (e) {}
        }, { filter: (d) => d.qsToken === String(runToken) });
        invoke(Channels.CHANNELS.SEARCH.QUICK, { root, q, limit: +limitSel.value, clientToken: String(runToken) }).then((r) => {
          if (runToken !== quickRunSeq) {
            if (r && r.id) invoke(Channels.CHANNELS.JOB.KILL, r.id).catch(() => {});
            return;
          }
          quickJob = r.id;
        }).catch((e) => {
          if (runToken !== quickRunSeq) return;   // 过期的那趟不弹错
          toast(window.api.errText(e), 'error'); engTag.textContent = T('就绪'); engTag.className = 'tag tag-gray';
          try { if (quickUnsub) { quickUnsub(); quickUnsub = null; } } catch (e2) {}
          quickJob = null;
          quickStopBtn.disabled = true;
          statsLine.textContent = '✗ ' + window.api.errText(e);
        });
      }
      inBox.addEventListener('input', schedule);
      /* 【页面生命周期】全局快扫的清理与回页复位交给统一接入。 */
      const lcQuick = window.registerPageLifecycle
        ? window.registerPageLifecycle('global-search', {
          onLeave() {
            quickRunSeq++; seq++;
            stopQuick();
            engTag.textContent = T('就绪'); engTag.className = 'tag tag-gray';
            statsLine.textContent = '';
          },
          onEnter() { quickRunSeq++; seq++; },
        })
        : null;
      if (!lcQuick) window.App.onCleanup(() => {
        quickRunSeq++; seq++;
        stopQuick();
        engTag.textContent = T('就绪'); engTag.className = 'tag tag-gray';
        statsLine.textContent = '';
      });
      if (!lcQuick && window.App.onEnter) window.App.onEnter(() => { quickRunSeq++; seq++; });
      refreshEnv();
      page.appendChild(div('card', div('card-title', T('搜索引擎')), envLine, volRow, hint));
      page.appendChild(div('card', div('card-title', T('搜索')),
        div('form-row', inBox, limitSel),
        div('form-row', engTag, ' ', statsLine),
        div('form-row', quickBtn, ' ', quickStopBtn, h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('扫描范围')), rootSel),
        listBox));
      setTimeout(() => { try { inBox.focus(); } catch (e) {} }, 100);
    }
  });

  /* ---------- 文件内容搜索 ---------- */
  register({ i18n: true,
    id: 'content-search', name: '文件内容搜索', nameEn: 'Content Search', module: MOD, icon: 'search',
    desc: '在目录里按文本/正则搜文件内容，逐行匹配实时流出（自动跳过二进制）', descEn: 'Search file contents recursively with pattern matching',
    keywords: ['内容', '搜索', 'grep', '正则', '文本'],
    render(page) {
      let root = '';
      const rootLabel = h('span', { class: 'field-hint' }, T('未选择'));
      const pickBtn = btn(T('选择目录…'), 'btn-secondary', async () => {
        try {
          const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
          if (d && d[0]) { root = d[0]; rootLabel.textContent = root; }
        } catch (e) {
          if (rootLabel.isConnected) toast(T('打开目录选择框失败：') + String((e && e.message) || e), 'error');
        }
      });
      const inBox = h('input', { class: 'input', placeholder: T('要搜索的内容…'), style: { flex: '1' } });
      const regexChk = h('input', { type: 'checkbox', class: 'checkbox' });
      const ciChk = h('input', { type: 'checkbox', class: 'checkbox' }); ciChk.checked = true;
      const extIn = h('input', { class: 'input input-sm', placeholder: T('扩展名过滤，如 js,txt,md（留空全部）'), style: { width: '230px' } });
      const status = h('span', { class: 'field-hint' }, '');
      /** @type {HTMLButtonElement} */ let startBtn = /** @type {HTMLButtonElement} */ (h('span'));
      /* 【停止必须"立刻生效"，不能等 jobId】见 doStop 的说明。 */
      function doStop() {
        searchRunSeq++;
        if (jobId) { invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => {}); jobId = null; }
        if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
        try {
          startBtn.disabled = false; stopBtn.disabled = true;
          S.set(status, 'cancelled', T('已停止'));
        } catch (e) {}
      }
      const stopBtn = btn(T('停止'), 'btn-danger-plain', doStop, 'square');
      stopBtn.disabled = true;
      const listBox = div('card-slot');
      let jobId = null, unsub = null;
      let searchRunSeq = 0;
      /* 【页面生命周期】内容搜索的离页清理交给统一接入。 */
      const lcSearch = window.registerPageLifecycle
        ? window.registerPageLifecycle('content-search', {
          onLeave() {
            searchRunSeq++;
            if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
            if (jobId) { invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => {}); jobId = null; }
            try {
              startBtn.disabled = false; stopBtn.disabled = true;
              S.set(status, 'left', T('已离开页面，搜索已停止'));
            } catch (e) {}
          },
        })
        : null;
      if (!lcSearch) window.App.onCleanup(() => {
        searchRunSeq++;
        if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
        if (jobId) { invoke(Channels.CHANNELS.JOB.KILL, jobId).catch(() => {}); jobId = null; }
        try {
          startBtn.disabled = false; stopBtn.disabled = true;
          S.set(status, 'left', T('已离开页面，搜索已停止'));
        } catch (e) {}
      });
      if (window.App.onEnter) window.App.onEnter(() => {
        searchRunSeq++;
        try { if (S.get(status) === 'left') S.clear(status); } catch (e) {}
      });
      // 持久单表流式追加
      let resTbody = null;
      const COLS = [
        { title: T('文件'), render: (td, r) => td.appendChild(h('span', { class: 'mono', style: { wordBreak: 'break-all', fontSize: '11px' } }, r.path)) },
        { title: T('行'), w: '56px', render: (td, r) => td.append(String(r.line)) },
        { title: T('内容'), render: (td, r) => td.appendChild(h('span', { class: 'field-hint', style: { wordBreak: 'break-all', fontSize: '11px' } }, r.text)) }
      ];
      function appendRows(rows) {
        if (!resTbody) {
          const table = h('table', { class: 'table' });
          const thead = h('thead');
          const trh = h('tr');
          for (const c of COLS) trh.appendChild(h('th', { scope: 'col', style: c.w ? { width: c.w } : null }, c.title));
          thead.appendChild(trh);
          table.appendChild(thead);
          resTbody = h('tbody');
          table.appendChild(resTbody);
          const wrap = div('table-scroll'); wrap.appendChild(table);
          listBox.appendChild(wrap);
        }
        for (const r of rows) {
          const tr = h('tr');
          for (const c of COLS) { const td = h('td'); c.render(td, r); tr.appendChild(td); }
          resTbody.appendChild(tr);
        }
      }
      async function startImpl() {
        if (!root) return toast(T('请先选择目录'), 'warn');
        const q = inBox.value.trim();
        if (!q) return toast(T('请输入搜索内容'), 'warn');
        if (regexChk.checked) { try { new RegExp(q); } catch (e) { return toast(T('正则无效：') + window.api.errText(e), 'error'); } }
        const runToken = ++searchRunSeq;
        resTbody = null; listBox.innerHTML = ''; S.set(status, 'running', T('搜索中…'));
        startBtn.disabled = true; stopBtn.disabled = false;
        try { if (unsub) { unsub(); unsub = null; } } catch (e) {}
        let n = 0;
        unsub = window.JobPrefix.subscribe('cs', (d) => {
          try {
            const j = JSON.parse(d.data);
            if (j.rows) { n += j.rows.length; appendRows(j.rows); }
            if (j.scanned != null && !j.done) S.set(status, 'running', T('已遍历 {v0} 个，已搜索 {v1} 个 · 命中 {v2} 行…', { v0: (j.walked || 0).toLocaleString(), v1: j.scanned.toLocaleString(), v2: n }));
            if (j.done) {
              startBtn.disabled = false; stopBtn.disabled = true; jobId = null;
              S.set(status, j.error ? 'error' : 'done', j.error ? ('✗ ' + j.error) : T('完成：命中 {v0} 行 · 搜索 {v1} 个文件（遍历 {v2} 个）· {v3}ms', { v0: j.matched, v1: j.scanned.toLocaleString(), v2: (j.walked || 0).toLocaleString(), v3: j.ms }));
            }
          } catch (e) {}
        }, { filter: (d) => d.csToken === String(runToken) });
        let r;
        try {
          r = await invoke(Channels.CHANNELS.CONTENT.SEARCH, { root, q, useRegex: regexChk.checked, ci: ciChk.checked, exts: extIn.value.trim(), limit: 1000, clientToken: String(runToken) });
        } catch (e) {
          if (!isCurrentRun(runToken, searchRunSeq)) return;
          try { if (unsub) { unsub(); unsub = null; } } catch (e2) {}
          startBtn.disabled = false; stopBtn.disabled = true;
          jobId = null;
          S.set(status, 'error', '✗ ' + window.api.errText(e));
          toast(window.api.errText(e), 'error');
          return;
        }
        if (runToken !== searchRunSeq) {
          if (r && r.id) invoke(Channels.CHANNELS.JOB.KILL, r.id).catch(() => {});
          return;
        }
        jobId = r.id;
      }
      const start = guard(startImpl);
      /* 现在 start 已初始化，把占位节点换成真按钮（见上面的 TDZ 说明） */
      const realStartBtn = btn(T('搜索'), 'btn-primary', start, 'search');
      if (startBtn.parentNode) startBtn.parentNode.replaceChild(realStartBtn, startBtn);
      startBtn = realStartBtn;
      inBox.addEventListener('keydown', (e) => { if (isEnterCommit(e)) start(); });
      page.appendChild(div('card', div('card-title', T('搜索范围')),
        div('form-row', pickBtn, rootLabel),
        div('form-row', inBox,
          h('label', { class: 'field-hint' }, regexChk, T(' 正则')),
          h('label', { class: 'field-hint' }, ciChk, T(' 忽略大小写')), startBtn, ' ', stopBtn),
        div('form-row', extIn, status), listBox));
    }
  });

  /* ---------- 7z 压缩包 ---------- */
  register({ i18n: true,
    id: 'archive-7z', name: '7z 压缩包', nameEn: '7-Zip Archive', module: MOD, icon: 'box',
    desc: '7z 格式压缩/解压，支持密码加密、分卷；检测到系统 7-Zip 时支持更多格式', descEn: 'Create and extract 7z / zip / tar archives, with password support',
    keywords: ['7z', '压缩', '解压', '密码', '分卷', 'rar'],
    render(page) {
      const engineLine = div('field-hint', T('检测引擎…'));
      /* eslint-disable-next-line no-unused-vars -- engines 是「先声明、按条件赋值」的写法：它在某些分支里被赋值，静态分析看不到所有分支的读取路径。直接删声明会让赋值变成隐式全局变量（严格模式下报错），是常见误报形态。 */
      let engines = null;
      const isArchivePath = (p) => {
        try {
          if (window.FileKind && typeof window.FileKind.kindOf === 'function') {
            return window.FileKind.kindOf(p).id === 'archive';
          }
        } catch (e) { /* 退回扩展名判断 */ }
        return /\.(7z|zip|tar|gz|tgz|bz2|xz|cab|lzh|rar)$/i.test(String(p || ''));
      };
      invoke(Channels.CHANNELS.SEVEN.STATUS).then((s) => {
        engines = s;
        engineLine.innerHTML = '';
        engineLine.appendChild(h('span', { class: 'tag ' + (s.za ? 'tag-green' : 'tag-red') }, s.za ? T('内置 7za ✓（7z/zip）') : T('内置 7za 缺失')));
        engineLine.appendChild(h('span', { class: 'tag ' + (s.full ? 'tag-green' : 'tag-gray') }, s.full ? T('系统 7-Zip ✓（含 rar 等全格式）') : T('系统 7-Zip 未检测（装后可解 rar）')));
      }).catch(() => { engineLine.textContent = T('引擎检测失败'); });
      /* 压缩 */
      const sevenPicker = filePicker({
        text: T('拖入或选择要压缩的文件/文件夹（可多选）'),
        emptyText: T('还没有添加文件或文件夹'),
        autoPending: false,
        pickProps: ['openFile', 'openDirectory', 'multiSelections']
      });
      const zipName = h('input', { class: 'input input-sm', placeholder: T('输出 .7z 路径（留空自动命名）'), style: { flex: '1' } });
      const pwdIn = h('input', { class: 'input input-sm', placeholder: T('密码（留空不加密）'), style: { width: '140px' } });
      const volIn = h('input', { type: 'number', class: 'input input-sm', placeholder: T('分卷MB'), style: { width: '90px' }, title: T('分卷大小（MB，留空不分卷）') });
      const cBtn = btn(T('压缩'), 'btn-primary', window.ui.guard(async () => {
        const cPaths = sevenPicker.paths;
        if (!cPaths.length) return toast(T('请先选择文件'), 'warn');
        try {
          let out = zipName.value.trim();
          if (!out) {
            const first = cPaths[0];
            const iSlash = Math.max(first.lastIndexOf('/'), first.lastIndexOf('\\'));
            const dir = iSlash > 0 ? first.slice(0, iSlash) : '.';
            out = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, dir + '/archive.7z');
          } else out = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, out.endsWith('.7z') ? out : out + '.7z');
          const r = await invoke(Channels.CHANNELS.SEVEN.COMPRESS, { files: cPaths, out, password: pwdIn.value || '', volumeMB: volIn.value ? +volIn.value : 0 });
          if (page.isConnected !== false) toast(T('压缩完成：') + fmtBytes(r.size), 'success');
        } catch (e) { if (page.isConnected !== false) toast(window.api.errText(e), 'error'); }
      }), 'box');
      /* 解压 */
      const exPath = { p: null };
      const exPicker = filePicker({
        text: T('拖入或选择压缩包（.7z / .zip）'),
        single: true,
        emptyText: T('还没有选择压缩包'),
        filter: isArchivePath,
        filters: [{ name: T('压缩包'), extensions: ['7z', 'zip', 'tar', 'gz', 'rar'] }],
        autoPending: false,
        onChange: (items) => { exPath.p = items.length ? items[0].path : null; }
      });
      const exPwd = h('input', { class: 'input input-sm', placeholder: T('密码（如有）'), style: { width: '140px' } });
      const exBtn = btn(T('解压'), 'btn-primary', window.ui.guard(async () => {
        if (!exPath.p) return toast(T('请先选择压缩包'), 'warn');
        try {
          const outDir = exPath.p.replace(/\.\w+$/, '') + '_extracted';
          const r = await invoke(Channels.CHANNELS.SEVEN.EXTRACT, { archive: exPath.p, outDir, password: exPwd.value || '' });
          if (page.isConnected !== false) toast(T('已解压到：') + r.outDir, 'success');
        } catch (e) { if (page.isConnected !== false) toast(window.api.errText(e), 'error'); }
      }), 'folder');
      page.appendChild(div('card', div('card-title', T('引擎')), engineLine,
        div('field-hint', T('内置 7za 支持 7z/zip/tar/gz 等并支持密码与分卷；RAR 等更多格式需系统安装 7-Zip 完整版。'))));
      page.appendChild(div('card', div('card-title', T('解压')), exPicker.el,
        div('form-row', exPwd, exBtn, h('span', { class: 'field-hint' }, T('解压到压缩包旁的同名目录')))));
      page.appendChild(div('card', div('card-title', T('压缩为 7z')), sevenPicker.el,
        div('form-row', zipName),
        div('form-row', pwdIn, h('span', { class: 'field-hint' }, ' '), volIn, cBtn)));
      /* 预览：不解压直接列出内容 */
      const pvPath = { p: null };
      let pvSeq = 0;
      const pvPicker = filePicker({
        text: T('拖入压缩包预览内容（不解压）'),
        single: true,
        emptyText: T('还没有选择压缩包'),
        filter: isArchivePath,
        filters: [{ name: T('压缩包'), extensions: ['7z', 'zip', 'tar', 'gz', 'rar'] }],
        autoPending: false,
        onChange: (items) => {
          pvPath.p = items.length ? items[0].path : null;
          pvSeq++;
          if (pvPath.p) listArchive(pvSeq); else pvBox.innerHTML = '';
        }
      });
      const pvPwd = h('input', { class: 'input input-sm', placeholder: T('密码（如有）'), style: { width: '130px' } });
      const pvBox = div('');
      async function listArchive(seqToken) {
        if (!pvPath.p) return;
        const mySeq = typeof seqToken === 'number' ? seqToken : ++pvSeq;
        const archive = pvPath.p;
        pvBox.innerHTML = '';
        pvBox.appendChild(window.ui.loadingBlock(T('读取压缩包…')));
        try {
          const r = await invoke(Channels.CHANNELS.SEVEN.LIST, { archive, password: pvPwd.value || '' });
          /* 旧包的 LIST 晚到、或用户已经换包：丢弃，不能覆盖新内容。 */
          if (mySeq !== pvSeq || pvPath.p !== archive) return;
          pvBox.innerHTML = '';
          const rows = r.entries.slice(0, 300);
          pvBox.appendChild(div('field-hint', T('共 {v0} 项{v1}', { v0: r.total, v1: r.total > 300 ? T('，显示前 300') : '' })));
          pvBox.appendChild(renderTable({
            columns: [
              { key: 'attr', title: T('类型'), width: '56px', render: x => h('span', { class: 'tag ' + (String(x.attr).includes('D') ? 'tag-blue' : 'tag-gray') }, String(x.attr).includes('D') ? T('目录') : T('文件')) },
              { key: 'size', title: T('大小'), width: '110px', render: x => String(x.attr).includes('D') ? '—' : fmtBytes(x.size) },
              { key: 'path', title: T('路径'), render: x => h('span', { class: 'mono', style: { wordBreak: 'break-all', fontSize: '11px' } }, x.path) }
            ],
            rows
          }));
        } catch (e) {
          if (mySeq !== pvSeq || pvPath.p !== archive) return;
          pvBox.innerHTML = '';
          pvBox.appendChild(div('field-err', '✗ ' + window.api.errText(e)));
        }
      }
      page.appendChild(div('card', div('card-title', T('预览（不解压）')), pvPicker.el,
        div('form-row', pvPwd, btn(T('列出内容'), 'btn-sm btn-secondary', listArchive, 'clipboard')), pvBox));
      if (window.ArchiveTools && typeof window.ArchiveTools.routePending === 'function') {
        const route = () => window.ArchiveTools.routePending(
          'archive-7z', exPicker, sevenPicker, isArchivePath);
        window.ArchiveTools.bindPendingRoute(exPicker, route);
        route();
      }
    }
  });
})();
