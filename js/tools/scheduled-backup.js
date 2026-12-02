/* 模块：系统与硬件 —— 定时备份
 *
 * ============ 这个工具解决什么 ============
 * 「定时任务」原来只能发通知、清临时文件，用户最常想要的
 * 「每天把某个目录备一份」做不了。这里补上。
 *
 * ============ 三个关键取舍 ============
 * ① **全量而非增量**：增量要记录上次快照（复制了哪些、mtime 多少），
 *    那份状态一旦损坏就会做出"以为改过了其实没备"的决定。备份的首要
 *    目标是可信，不是快。
 * ② **失败不留半套**：主进程先复制到临时目录，成功后才改成正式名；
 *    中途失败就删掉。用户要么拿到完整备份，要么什么都没有。
 * ③ **每次备份带时间戳**：不覆盖上一次。备份的价值在于"能回到过去"，
 *    覆盖式备份会把上一个好版本也弄坏。
 */
(function () {
  const Channels = window.Channels;
  const { register } = window.Registry;
  const { div, h, btn, toast, progressEl, fmtBytes } = window.ui;
  const { invoke } = window.api;

  register({
    id: 'scheduled-backup',
    name: '定时备份',
    nameEn: 'Scheduled Backup',
    module: 'system',
    icon: 'archive',
    i18n: true,
    desc: '按计划把目录完整复制到备份位置，每次带时间戳，失败不留半套',
    descEn: 'Copy a folder to a backup location on a schedule, timestamped, all-or-nothing',
    keywords: ['备份', 'backup', '定时备份', '同步', '复制目录', '归档'],
    render(page) {
      const T = (zh, en) => (window.i18n && window.i18n.lang === 'en' ? en : zh);

      /* ---------- 状态 ---------- */
      let src = '';
      let dest = '';
      /* 增量开关：勾上就在已有备份上叠加，只复制变化的文件 */
      let incremental = false;
      let runSeq = 0;        // per-run 序号（本项目的统一约定）
      let curJobId = null;
      /* 离页时按分级保留下来的任务 id：回页时用它提示"还在后台跑"。
       * 与 curJobId 分开，是因为 curJobId 表示"本页当前负责的任务"，
       * 留下之后本页就不再负责它了（取消交给任务指示器）。 */
      let keptJobId = null;
      let unsub = null;
      let disposed = false;

      const srcText = h('span', { class: 'field-hint', style: { flex: '1', wordBreak: 'break-all' } }, T('未选择', 'none'));
      const destText = h('span', { class: 'field-hint', style: { flex: '1', wordBreak: 'break-all' } }, T('未选择', 'none'));
      const status = h('span', { class: 'field-hint' }, '');
      const prog = progressEl(T('备份中', 'Backing up'));

      /* ---------- 选目录 ---------- */
      async function pickSource() {
        const r = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
        if (!r || !r[0]) return;
        src = r[0];
        srcText.textContent = src;
        srcText.style.color = '';
      }
      async function pickDest() {
        const r = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
        if (!r || !r[0]) return;
        dest = r[0];
        destText.textContent = dest;
        destText.style.color = '';
      }

      /* ---------- 立即备份一次 ---------- */
      async function backupOnce() {
        if (!src) { toast(T('请先选择要备份的目录', 'Choose a folder to back up first'), 'warn'); return; }
        if (!dest) { toast(T('请先选择备份到哪里', 'Choose where to back up first'), 'warn'); return; }

        const runToken = ++runSeq;
        const myJob = 'bak-ui' + runToken;
        runBtn.disabled = true;
        stopBtn.disabled = false;
        prog.show();
        prog.set(0);
        status.textContent = T('正在统计并复制…', 'Scanning and copying…');
        status.style.color = '';

        /* 【先订阅再发请求】反过来会丢掉最初几个进度事件。
         * claimId 用提前定下的 id，避免同前缀的其它备份把订阅抢走。 */
        if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
        unsub = window.JobPrefix.subscribe('bak', (d) => {
          if (runToken !== runSeq) return;          // 过期轮不写界面
          try {
            const p = JSON.parse(d.data || '{}');
            if (typeof p.files === 'number') {
              status.textContent = T('已复制 ' + p.files + ' 个文件，' + fmtBytes(p.size || 0),
                'Copied ' + p.files + ' files, ' + fmtBytes(p.size || 0));
            }
          } catch (e) {}
        }, { claimId: myJob });

        try {
          /* 第三个参数是增量开关；未勾选时走全量（失败不留半套） */
        const r = await invoke(Channels.CHANNELS.FS.COPY_TREE, src, dest, incremental);
          if (runToken !== runSeq || disposed) return;   // 页面已离开：不写界面
          prog.set(100);
          const skipped = r && r.skippedLinks ? T('，跳过 ' + r.skippedLinks + ' 个链接',
            ', skipped ' + r.skippedLinks + ' links') : '';
          /* 增量执行时如实说「跳过多少个没变的」，否则用户会疑惑为什么这么快 */
          const incNote = (incremental && r.skippedUnchanged)
            ? T('，其中 ' + r.skippedUnchanged + ' 个未变已跳过', ', ' + r.skippedUnchanged + ' unchanged skipped')
            : '';
          /* 【英文分支也要带上 incNote】原来只有中文串拼了 incNote，英文模式
           * 增量备份"跳过了多少没变的"这条说明会整句消失 —— 用户看到的还是
           * "Done: N files"，与中文界面不同。两边结构必须一致。 */
          status.textContent = T(
            '备份完成：' + r.copied + ' 个文件，' + fmtBytes(r.bytes) + skipped + incNote,
            'Done: ' + r.copied + ' files, ' + fmtBytes(r.bytes) + skipped + incNote);
          status.style.color = 'var(--success, #1a7f37)';
          toast(T('备份完成', 'Backup finished'), 'success');
          await loadHistory();
        } catch (e) {
          if (runToken !== runSeq || disposed) return;
          /* 【走人话层】主进程抛的是系统原文，errText 会翻成可操作的提示 */
          const msg = window.api.errText(e);
          status.textContent = '✗ ' + msg;
          status.style.color = 'var(--danger, #c00)';
          toast(msg, 'error', 8000);
        } finally {
          if (runToken === runSeq) {
            runBtn.disabled = false;
            stopBtn.disabled = true;
            if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
            curJobId = null;
            setTimeout(() => { if (runToken === runSeq) prog.hide(); }, 1200);
          }
        }
      }

      /* ---------- 停止 ---------- */
      function stopBackup() {
        runSeq++;                 // 立刻作废本轮
        /* 【用户主动点「停止」必须真的杀，不能套用 shouldKillJob】
         * shouldKillJob 回答的是"**离开页面**时该不该杀"，备份属 bg 档，
         * 答案是"不杀"。这条判据被误用到这里时，用户点停止：
         * 任务照跑（文件继续复制），界面却写着"已停止：已复制的文件已清理"——
         * 用户以为停了、关掉电脑，第二天发现备份只写了一半。
         * 判据的适用场景只有"离页"，用户明确的停止意图是无条件的。 */
        if (curJobId) { invoke(Channels.CHANNELS.JOB.KILL, curJobId).catch(() => {}); }
        curJobId = null;
        if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
        runBtn.disabled = false;
        stopBtn.disabled = true;
        prog.hide();
        status.textContent = T('已停止：已复制的文件已清理，目标位置不会留下半套备份',
          'Stopped: partial files were cleaned up, no half backup was left behind');
        status.style.color = '';
      }

      /* ---------- 备份历史 ---------- */
      const histBox = div('');
      async function loadHistory() {
        histBox.innerHTML = '';
        if (!dest) { histBox.appendChild(div('field-hint', T('选择备份位置后会显示历史', 'History appears after you choose a destination'))); return; }
        /* 历史 = 目标目录下形如 <name>.hehe-bak-<stamp> 或正式名的子目录。
         * 用主进程的目录列举，避免渲染层自己拼路径。 */
        let list = [];
        try {
          const r = await invoke(Channels.CHANNELS.FS.DIR_CHILDREN, dest);
          list = (r && (r.children || r.list || r)) || [];
        } catch (e) { list = []; }
        const dirs = (Array.isArray(list) ? list : []).filter((x) => x && x.isDir)
          .sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).slice(0, 10);
        if (!dirs.length) {
          histBox.appendChild(div('field-hint', T('还没有备份记录', 'No backups yet')));
          return;
        }
        const rows = dirs.map((d) => [
          d.name,
          d.size != null ? fmtBytes(d.size) : '—',
          d.mtime ? new Date(d.mtime).toLocaleString('zh-CN', { hour12: false }) : '—',
        ]);
        histBox.appendChild(window.ui.renderTable(
          [T('备份', 'Backup'), T('体积', 'Size'), T('时间', 'Time')], rows));
      }

      /* ---------- 组装界面 ---------- */
      const srcBtn = btn(T('选择源目录…', 'Choose source…'), 'btn-sm', pickSource, 'folder');
      const destBtn = btn(T('选择备份位置…', 'Choose destination…'), 'btn-sm', pickDest, 'folder');
      const runBtn = btn(T('立即备份', 'Back up now'), 'btn-primary', backupOnce, 'download');
      const stopBtn = btn(T('停止', 'Stop'), 'btn-danger-plain', stopBackup, 'square');
      stopBtn.disabled = true;

      /* 【页面生命周期】与全项目一致：离开页面立刻作废本轮、杀掉任务、
       * 退订；回来时复位界面。不这样做的话，切页后备份会继续跑而用户
       * 既看不到进度也没法停（R16 起全项目统一的做法）。 */
      /* 【页面生命周期】cleanup 与 onEnter 一并交给统一接入。 */
      const lc = window.registerPageLifecycle
        ? window.registerPageLifecycle('scheduled-backup', {
          onLeave() {
            disposed = true;
            runSeq++;
            /* 【离页按分级，不是无条件杀】bak 是 bg 档：主进程那趟复制
             * 脱离渲染层也能跑完，留着比杀掉合理（用户等了十分钟的备份
             * 不该因为去看一眼别的工具就白跑）。留下的任务会进任务指示器，
             * 能看进度、能取消。
             * keptJobId 用于回页时告诉用户"它还在跑" —— 否则页面回到空闲态，
             * 用户会以为备份已结束。 */
            if (curJobId) {
              const keep = !(window.shouldKillJob && window.shouldKillJob(curJobId));
              if (keep) keptJobId = curJobId;
              else invoke(Channels.CHANNELS.JOB.KILL, curJobId).catch(() => {});
              curJobId = null;
            }
            if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
            prog.hide();
            if (runBtn) runBtn.disabled = false;
            if (stopBtn) stopBtn.disabled = true;
            if (status) {
              status.textContent = keptJobId
                ? T('已离开页面；备份在后台继续（右上角任务列表可查看/取消）',
                  'Left the page; the backup keeps running (see the task list)')
                : T('已离开页面，本轮备份已停止', 'Left the page; this backup was stopped');
            }
          },
          onEnter() {
            disposed = false;
            runBtn.disabled = false;
            stopBtn.disabled = true;
            status.textContent = '';
            /* 回页先如实说明上次那趟还在后台 —— 覆盖成空会让用户以为已结束 */
            if (keptJobId) {
              keptJobId = null;
              status.textContent = T('有备份任务仍在后台运行（右上角任务列表可查看/取消）',
                'A backup is still running in the background (see the task list)');
            }
            loadHistory();
            /* 页面内快捷键是全局单表，切页会被清空；keepalive 复用不重跑
             * render，所以回来时必须重注册，否则 Ctrl+Enter 静默失效。 */
            try { registerHotkeys(); } catch (e) {}
          },
        })
        : null;
      if (!lc) window.App.onCleanup(() => {
        disposed = true;
        runSeq++;
        if (curJobId) {
          const keep = !(window.shouldKillJob && window.shouldKillJob(curJobId));
          if (keep) keptJobId = curJobId;
          else invoke(Channels.CHANNELS.JOB.KILL, curJobId).catch(() => {});
          curJobId = null;
        }
        if (unsub) { try { unsub(); } catch (e) {} unsub = null; }
        prog.hide();
        if (runBtn) runBtn.disabled = false;
        if (stopBtn) stopBtn.disabled = true;
        if (status) {
          status.textContent = keptJobId
            ? T('已离开页面；备份在后台继续（右上角任务列表可查看/取消）',
              'Left the page; the backup keeps running (see the task list)')
            : T('已离开页面，本轮备份已停止', 'Left the page; this backup was stopped');
        }
      });
      if (!lc && window.App.onEnter) {
        window.App.onEnter(() => {
          disposed = false;
          runBtn.disabled = false;
          stopBtn.disabled = true;
          status.textContent = '';
          if (keptJobId) {
            keptJobId = null;
            status.textContent = T('有备份任务仍在后台运行（右上角任务列表可查看/取消）',
              'A backup is still running in the background (see the task list)');
          }
          loadHistory();
          try { registerHotkeys(); } catch (e) {}
        });
      }

      /* 【页面内快捷键】备份是"配好点开始"的流程，键盘启动更顺。
       * 写成函数是因为 render 与「复用回来」两条路径都要调。 */
      function registerHotkeys() {
        if (!window.PageHotkeys) return;
        window.PageHotkeys.register('scheduled-backup', [
          {
            id: 'start',
            combo: 'Ctrl+Enter',
            label: T('立即备份', 'Back up now'),
            run: () => { if (!runBtn.disabled) runBtn.click(); },
          },
          {
            id: 'stop',
            combo: 'Ctrl+Shift+Enter',
            label: T('停止', 'Stop'),
            run: () => { if (!stopBtn.disabled) stopBtn.click(); },
          },
        ]);
      }

      page.appendChild(div('card',
        div('card-title', T('选择目录', 'Choose folders')),
        div('form-row', srcBtn, srcText),
        div('form-row', destBtn, destText),
        div('field-hint', T(
          '每次备份都会在目标位置新建一个带时间戳的目录，不覆盖旧的。复制中途失败会清理掉半套结果。',
          'Each run creates a timestamped folder in the destination and never overwrites an old one. A failed run cleans up after itself.')),
      ));

      page.appendChild(div('card',
        div('card-title', T('备份', 'Back up')),
        /* 增量开关：勾上后在已有备份上叠加，只复制大小与 mtime 都变了的文件。
         * 默认关 —— 全量"失败不留半套"的语义更可信，不是默认值更合适。 */
        div('form-row',
          (function () {
            const cb = h('input', { type: 'checkbox', id: 'bak-inc' });
            cb.addEventListener('change', () => { incremental = !!cb.checked; });
            return h('label', { class: 'field-hint', style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
              cb, T('增量（只复制变化的文件，保留已有备份）', 'Incremental (copy only changed files, keep existing backups)'));
          })()),
        div('form-row', runBtn, ' ', stopBtn, status),
        prog.el,
      ));

      page.appendChild(div('card',
        div('card-title', T('最近备份', 'Recent backups')),
        histBox,
      ));

      /* 【页面内快捷键的注册点在 registerHotkeys() 里，见上文】
       * 原先这段内联在这里，只在 render 时跑一次 —— 切页回来（keepalive）
       * 就再也注册不上了。 */
      registerHotkeys();

      loadHistory();
    },
  });
})();
