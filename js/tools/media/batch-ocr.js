/* 模块：多媒体处理 —— batch-ocr（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { register } = window.Registry;
  const { div, btn, toast, progressEl } = window.ui;
  const { invoke } = window.api;
  const { imgDataUrl } = window.MediaShared;
  const Vendor = /** @type {any} */ (window).Vendor;
  /* OCR 的超时与失败归因（lib/ocr-guard.js，UMD 挂到 window） */
  const OcrGuard = window.OcrGuard;
  const MOD = 'media';

register({
    id: 'batch-ocr', name: '批量图片 OCR', nameEn: 'Batch Image OCR', module: MOD, icon: 'eye',
    desc: '整个文件夹的图片逐张识别文字，汇总导出为文本（本地引擎）', descEn: 'Run OCR over every image in a folder and export the text in one file (local engine)',
    keywords: ['批量', 'ocr', '识别', '文件夹'],
    render(page) {
      let dir = '';
      const langSel = h('select', { class: 'select input-sm' },
        h('option', { value: 'chi_sim+eng' }, '中文+英文'), h('option', { value: 'chi_sim' }, '仅中文'), h('option', { value: 'eng' }, '仅英文'));
      const dirLabel = h('span', { class: 'field-hint' }, '未选择');
      const pickBtn = btn('选择文件夹…', 'btn-secondary', async () => {
        try {
          const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
          if (d && d[0]) { dir = d[0]; dirLabel.textContent = dir; }
        } catch (e) {
          if (dirLabel.isConnected) toast('打开目录选择框失败：' + String((e && e.message) || e), 'error');
        }
      });
      const prog = progressEl(); prog.hide();
      const status = h('span', { class: 'field-hint' }, '');
      const out = h('textarea', { class: 'pane-ta', placeholder: '识别结果（文件名 + 内容）…', style: { minHeight: '220px' } });
      const saveBtn = btn('导出 TXT', 'btn-sm btn-secondary', async () => {
        if (!out.value) return toast('还没有识别结果，请先点「开始批量识别」', 'warn');
        let p;
        try {
          p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'ocr-result.txt' });
        } catch (e) {
          if (out.isConnected) toast('打开保存框失败：' + String((e && e.message) || e), 'error');
          return;
        }
        if (!p) return;
        try {
          await invoke(Channels.CHANNELS.FS.WRITE_TEXT, p, out.value);
          if (out.isConnected) toast('已导出：' + p, 'success');
        } catch (e) { if (out.isConnected) toast('导出失败：' + window.api.errText(e), 'error'); }
      });
      /* 【防重入，并且要说清楚「上一轮还活着」】
       * 原来是一个裸 `if (running) return;` —— 用户点了没反应、也没有任何提示，
       * 只能猜是不是卡了。
       * 更要紧的是：超时**不会**终止 tesseract 的 worker（该库没有中止接口），
       * 只是把控制权还给用户。于是每张超时的图都留下一个后台 worker，
       * 20 张全超时就是 20 个僵尸。允许并发再起一轮会让这个问题翻倍。
       * 所以这里挡下来，并明确告诉用户为什么 ——
       * 不能只说「已在运行中」，那看不出「上一次可能还在后台耗着」。 */
      let running = false;
      let cancelFlag = false;
      /* 每一批的序号：离页/重新开始后，旧批的 LIST 返回、单张 OCR 结果
       * 都不能再写进复用页面的结果框。 */
      let ocrSeq = 0;
      /* 旧批虽然已经从界面上“停下”，但底层 Tesseract.recognize 没有中止接口，
       * 当前这张可能还在跑；用一个时间窗挡住第二批立刻发起 worker。
       * 【为什么是时间窗而不是布尔量】离页时只知道“这一张还在跑”，并不知道它
       * 什么时候结束（无中止接口）。原来的布尔量 ocrPending 被 onLeave 置 true
       * 之后，旧批走到 finally 又会无条件清成 false —— 用户切回页面立刻点开始，
       * 就会出现两个 worker 叠加（正是上面那段要防的僵尸）。改成“离页时把锁
       * 设到单张超时上限”，窗口内不许再起，窗口过了自动放开。 */
      let ocrPendingUntil = 0;
      const ocrRunBtn = btn('开始批量识别', 'btn-primary', run, 'search');
      const ocrStopBtn = btn('停止', 'btn-danger-plain', () => { cancelFlag = true; ocrStopBtn.disabled = true; }, 'square');
      ocrStopBtn.disabled = true;
      async function run() {
        if (!dir) return toast('请先选择文件夹', 'warn');
        /* 引擎按需加载期间可能离页：onLeave 已递增 ocrSeq，晚到后不再开跑。 */
        const startSeq = ocrSeq;
        /* 同 screenshot-ocr：OCR 引擎按需加载，失败时说清是引擎问题。 */
        if (!window.Tesseract && Vendor) {
          try { await Vendor.ensure('tesseract'); }
          catch (e) {
            if (startSeq === ocrSeq) toast('OCR 引擎加载失败：' + window.api.errText(e), 'error');
            return;
          }
        }
        if (startSeq !== ocrSeq) return;
        if (!window.Tesseract) return toast('OCR 引擎未加载，请重启应用', 'error');
        if (running) {
          status.textContent = '上一次识别仍在进行，请等它结束（或等单张超时）';
          toast('上一次识别仍在后台，请稍候', 'warn');
          return;
        }
        if (Date.now() < ocrPendingUntil) {
          status.textContent = '上一次识别仍在后台收尾（单张超时前无法中止），请稍候再开始';
          toast('上一次识别仍在后台收尾，请稍候', 'warn');
          return;
        }
        /* 本轮必须锁定开始时的目录：识别期间用户还能点「选择文件夹…」，
         * 若继续读可变的 dir，后面每张图都会去新目录找旧目录的文件名。 */
        const runDir = dir;
        /* 语言也锁定：整批识别期间切换语言只影响下一批，不能中间几张中文几张英文。 */
        const runLang = langSel.value;
        const myRun = ++ocrSeq;
        cancelFlag = false;
        running = true; prog.show(); out.value = '';
        ocrRunBtn.disabled = true;
        /* 【停止按钮必须真的可用】它初始 disabled（空闲时不该能点），
         * 但原实现没有在开工时解开：整批识别期间「停止」一直是灰的，
         * 而 cancelFlag 的整套停止机制都以"用户能按到它"为前提。 */
        ocrStopBtn.disabled = false;
        try {
          const items = await invoke(Channels.CHANNELS.FS.LIST, runDir);
          if (myRun !== ocrSeq) return;
          const imgs = items.filter(x => /\.(png|jpe?g|bmp|webp)$/i.test(x.name || x));
          if (!imgs.length) { running = false; toast('该文件夹没有图片', 'warn'); return; }
          let done = 0;
          for (const it of imgs) {
            if (cancelFlag || myRun !== ocrSeq) break;   // 用户点了停止，或已离开页面
            const name = it.name || it;
            const p = (runDir.replace(/[\\/]+$/, '')) + '/' + name;
            status.textContent = `识别中 ${done + 1}/${imgs.length}：` + name;
            try {
              const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p);
              if (cancelFlag || myRun !== ocrSeq) break;
              /* 【单张也要超时】批量场景下"卡住"更致命：一张图永挂，
               * 整个循环停在它上面，用户看到的是"识别中 3/20"再也不动，
               * 而且没有任何错误提示。超时后按单张失败记，继续下一张 ——
               * 宁可跳过一张，不要让整批停死。
               * 超时值取单张的默认值：批量的慢是"张数多"，不是"单张慢"。 */
              const res = await OcrGuard.withTimeout(
                window.Tesseract.recognize(imgDataUrl(p, r.b64), runLang, {
                  workerPath: 'node_modules/tesseract.js/dist/worker.min.js', corePath: 'node_modules/tesseract.js-core'
                }),
                OcrGuard.DEFAULT_TIMEOUT_MS
              );
              /* 单张识别可能跑几十秒；返回时页面若已切走，结果不能再追加。 */
              if (myRun !== ocrSeq) return;
              out.value += `===== ${name} =====\n${(res.data.text || '').trim()}\n\n`;
            } catch (e) {
              if (myRun !== ocrSeq) return;
              /* 失败原因走同一套归因，批量导出的文本里也要能看懂为什么失败。 */
              out.value += `===== ${name} =====\n（识别失败：${OcrGuard.failReason(e)}）\n\n`;
            }
            done++; prog.set(done / imgs.length * 100);
          }
          /* 旧批收尾不能改写复用页面：用户可能已经重新开始一批。 */
          if (myRun !== ocrSeq) return;
          /* 【点了停止就不能说"完成"】原来 break 之后照样写「完成：N 张」并弹
           * 「批量识别完成」—— 20 张停在第 3 张也报完成。停了就说停了，并给出
           * 已识别的张数（结果仍然可以导出）。 */
          if (cancelFlag) {
            status.textContent = `已停止：已识别 ${done} / ${imgs.length} 张，已识别的结果可导出`;
            toast(`已停止（已识别 ${done} / ${imgs.length} 张）`, 'warn');
          } else {
            status.textContent = `完成：${imgs.length} 张`;
            toast('批量识别完成', 'success');
          }
        } catch (e) {
          if (myRun === ocrSeq) { status.textContent = '✗ ' + window.api.errText(e); toast(window.api.errText(e), 'error'); }
        }
        finally {
          /* 旧批 finally 不能清掉新批的 running/按钮。 */
          if (myRun === ocrSeq) { running = false; prog.hide(); ocrStopBtn.disabled = true; ocrRunBtn.disabled = false; }
          /* 【只清自己这一代的窗】旧批 finally 不能把 onLeave 刚设下的时间窗
           * 清掉 —— 那正好是“底层 worker 可能还在跑”的那段时间。 */
          if (myRun === ocrSeq) ocrPendingUntil = 0;
        }
      }
      /* 【离开页面 = 停止】原来没有任何 cleanup：切页后整批图片继续逐张识别
       * （每张都可能起一个 tesseract worker），而页面上没有任何停止入口。
       * 单张超时不会终止 worker（库没有中止接口），所以只能保证"不再开始下一张"。 */
      /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
       * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
      const lcbatch_ocr = window.PageLifecycle
        ? window.PageLifecycle.create('batch-ocr', {
          onLeave() {
          cancelFlag = true;
          ocrSeq++;
          try {
            prog.hide(); ocrStopBtn.disabled = true;
            /* 正在跑：底层 OCR 可能还要等到单张超时才结束，标记 pending
             * 阻止复用回来立刻再起一批，避免两个 worker 叠加。 */
            if (running) { status.textContent = '已离开页面，识别已停止'; ocrPendingUntil = Date.now() + OcrGuard.DEFAULT_TIMEOUT_MS; }
            running = false;
            ocrRunBtn.disabled = false;
          } catch (e) {}
      
          },
        })
        : null;
      if (lcbatch_ocr) {
        window.App.onCleanup(() => lcbatch_ocr.leave());
      } else {
        /* 退回原实现 */
        window.App.onCleanup(() => {
        cancelFlag = true;
        ocrSeq++;
        try {
          prog.hide(); ocrStopBtn.disabled = true;
          /* 正在跑：底层 OCR 可能还要等到单张超时才结束，把时间窗设到单张
           * 超时上限，阻止复用回来立刻再起一批，避免两个 worker 叠加。 */
          if (running) { status.textContent = '已离开页面，识别已停止'; ocrPendingUntil = Date.now() + OcrGuard.DEFAULT_TIMEOUT_MS; }
          running = false;
          ocrRunBtn.disabled = false;
        } catch (e) {}
      })
      };
      if (window.App.onEnter) {
        window.App.onEnter(() => {
          try {
            if (/^已离开页面/.test(status.textContent || '')) status.textContent = '上一次识别已停止，可重新开始';
          } catch (e) {}
        });
      }
      page.appendChild(div('card', div('card-title', '图片文件夹'), div('form-row', pickBtn, dirLabel, langSel)));
      page.appendChild(div('card', div('card-title', '识别'),
        div('form-row', ocrRunBtn, ocrStopBtn, prog.el, status),
        out, div('form-row', saveBtn)));
    }
  })
})();
