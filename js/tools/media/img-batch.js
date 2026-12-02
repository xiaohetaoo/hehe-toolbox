/* 模块：多媒体处理 —— img-batch（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { register } = window.Registry;
  const { div, btn, toast, filePicker, fmtBytes, progressEl } = window.ui;
  const { invoke } = window.api;
  const MOD = 'media';
  const { isImgPath, IMG_FILTER, loadImg } = window.MediaShared;

register({
    id: 'img-batch', name: '图片批量处理', nameEn: 'Batch Images', module: MOD, icon: 'image',
    desc: '批量缩放、旋转、格式转换（JPG/PNG/WebP）、压缩', descEn: 'Process a whole folder of images at once: resize, convert, rename',
    keywords: ['图片', '批量', '缩放', '转换', '压缩'],
    render(page) {
      let running = false; // 防重入标志：处理中禁止重复点击
      /* 【per-run 序号】cleanup 会把 running 放回 false；如果用户回来后立刻再点
       * 「开始」，新一轮开头会把 cancelFlag 重新置 false —— 而上一轮的循环
       * 还在 await 解码中，醒来后看到 cancelFlag=false 就继续写盘了。
       * 两轮并发写同一批文件，且旧轮结束时还会把新一轮的 running/prog 复位。
       * 序号让旧轮在下一个检查点永久退出。 */
      let batchRunSeq = 0;
      /* 停止标志：停止按钮与离开页面共用（同 img-compress / img-watermark）。
       * 原来这个批量工具既没有停止按钮也没有 cleanup：切页后整批继续逐张写盘。 */
      let cancelFlag = false;
      const stopBtn = btn('停止', 'btn-danger-plain', () => { cancelFlag = true; stopBtn.disabled = true; }, 'square');
      stopBtn.disabled = true;
      const picker = filePicker({
        text: '拖入或选择要处理的图片（可多选）',
        filters: [IMG_FILTER],
        filter: isImgPath,
        onReject: (n) => toast(`已忽略 ${n} 个非图片文件`, 'warn')
      });
      const scaleIn = h('input', { type: 'number', class: 'input input-sm', value: '100', style: { width: '80px' } });
      const widthIn = h('input', { type: 'number', class: 'input input-sm', placeholder: '宽', style: { width: '80px' } });
      const heightIn = h('input', { type: 'number', class: 'input input-sm', placeholder: '高', style: { width: '80px' } });
      const rotateSel = h('select', { class: 'select input-sm' }, h('option', { value: '0' }, '不旋转'), h('option', { value: '90' }, '90°'), h('option', { value: '180' }, '180°'), h('option', { value: '270' }, '270°'));
      const fmtSel = h('select', { class: 'select input-sm' }, h('option', { value: 'keep' }, '保持原格式'), h('option', { value: 'image/jpeg' }, 'JPG'), h('option', { value: 'image/png' }, 'PNG'), h('option', { value: 'image/webp' }, 'WebP'));
      const qualityIn = h('input', { type: 'number', class: 'input input-sm', value: '85', min: '10', max: '100', style: { width: '80px' } });
      const outDirIn = h('input', { class: 'input input-sm', placeholder: '输出目录（留空 = 源文件旁的 hehe-processed 目录）', style: { flex: '1' } });
      const pickOutBtn = btn('选择…', 'btn-sm btn-secondary', async () => {
        const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
        if (d && d[0]) outDirIn.value = d[0];
      });
      const prog = progressEl(); prog.hide();
      const status = h('span', { class: 'field-hint' }, '');
      const preview = div('');
      async function run() {
        if (running) return; // 防重入：双击「开始」会并发跑两遍
        if (!picker.count) return toast('请先选择图片', 'warn');
        cancelFlag = false;
        running = true;
        const batchToken = ++batchRunSeq;
        prog.show();
        stopBtn.disabled = false;
        picker.setLocked(true);
        let outDir = outDirIn.value.trim();
        const paths = picker.paths.slice();
        if (!outDir) {
          const firstDir = window.PathText.dirname(paths[0]);
          outDir = firstDir + '/hehe-processed';
          try { await invoke(Channels.CHANNELS.FS.MKDIR, outDir); } catch (e) { if (batchToken !== batchRunSeq) return; running = false; prog.hide(); picker.setLocked(false); stopBtn.disabled = true; return toast('创建输出目录失败：' + window.api.errText(e), 'error'); }
        } else { try { await invoke(Channels.CHANNELS.FS.MKDIR, outDir); } catch (e) { if (batchToken !== batchRunSeq) return; running = false; prog.hide(); picker.setLocked(false); stopBtn.disabled = true; return toast('创建输出目录失败：' + window.api.errText(e), 'error'); } }
        /* 建目录期间切页：不再清空预览/写状态，也不启动这一轮。 */
        if (batchToken !== batchRunSeq) return;
        let ok = 0, fail = 0;
        preview.innerHTML = '';
        status.textContent = `处理中 0/${paths.length}…`;
        try {
        for (let i = 0; i < paths.length; i++) {
          if (cancelFlag || batchToken !== batchRunSeq) break;   // 用户点了停止，或已离开页面
          prog.set((i + 1) / paths.length * 100);
          status.textContent = `处理中 ${i + 1}/${paths.length}…`;
          const p = paths[i];
          try {
            const img = await loadImg(p);
            const canvas = document.createElement('canvas');
            let w = img.naturalWidth, h2 = img.naturalHeight;
            const scale = Math.min(500, Math.max(10, parseInt(scaleIn.value) || 100));
            if (widthIn.value || heightIn.value) {
              const wv = Math.max(1, Math.round(+widthIn.value) || 0);
              const hv = Math.max(1, Math.round(+heightIn.value) || 0);
              if (wv && hv) { w = wv; h2 = hv; }
              else if (wv) { w = wv; h2 = Math.round(w * img.naturalHeight / img.naturalWidth); }
              else { h2 = hv; w = Math.round(h2 * img.naturalWidth / img.naturalHeight); }
            } else if (scale !== 100) { w = Math.round(w * scale / 100); h2 = Math.round(h2 * scale / 100); }
            const rot = parseInt(rotateSel.value) || 0;
            if (rot === 90 || rot === 270) { canvas.width = h2; canvas.height = w; }
            else { canvas.width = w; canvas.height = h2; }
            const ctx = canvas.getContext('2d');
            ctx.translate(canvas.width / 2, canvas.height / 2);
            ctx.rotate(rot * Math.PI / 180);
            ctx.drawImage(img, -w / 2, -h2 / 2, w, h2);
            let mime = fmtSel.value;
            if (mime === 'keep') {
              const ext = p.split('.').pop().toLowerCase();
              mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
            }
            const q = Math.min(100, Math.max(10, parseInt(qualityIn.value) || 85)) / 100;
            const dataUrl = canvas.toDataURL(mime, q);
            /* 【编码完再判一次停止】循环开头只能挡住"下一张"，而一张 4000×3000
             * 的图解码 + 编码可能耗时数秒。用户点「停止」或切页发生在这一段时间里时，
             * 原来仍会把这一张写盘 —— 但此时状态行已经写"已停止"，磁盘上却多出一个文件。 */
            if (cancelFlag || batchToken !== batchRunSeq) break;
            const name = p.split(/[\\/]/).pop().replace(/\.\w+$/, mime === 'image/jpeg' ? '.jpg' : mime === 'image/png' ? '.png' : mime === 'image/webp' ? '.webp' : '.' + (p.split('.').pop()));
            const outPath = outDir.replace(/[\\/]$/, '') + '/' + name;
            // 输出路径必须唯一：既要防止盖掉**输入原图**（输出目录选成原目录、
            // 格式不变时输出名与原名相同），也要防止盖掉**目录里已有的同名文件**
            // （例如 a.png 转 jpg 时会盖掉原本就存在的 a.jpg，
            //  或上一轮的输出 a.jpg 被这一轮冲掉）。
            // fs:unique-path 在目标不存在时原样返回，所以无损。
            const finalPath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, outPath);
            /* UNIQUE_PATH 期间点停止/切页：这一张不再落盘。 */
            if (cancelFlag || batchToken !== batchRunSeq) break;
            await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, finalPath, dataUrl.split(',')[1]);
            ok++;
            /* 写盘后立刻复查并追加结果行（R30-18 锁的正是"复查必须在追加之前"）。 */
            if (cancelFlag || batchToken !== batchRunSeq) break;
            preview.appendChild(div('form-row', h('span', { class: 'tag tag-green' }, '✓'), h('span', { style: { flex: '1', fontSize: '12px', wordBreak: 'break-all' } }, name)));
            /* 【尺寸是附加信息，读不到就算了】原来两次 STAT 夹在 ok++ 与追加之间，
             * 任何一次抛错（原图恰好在这一瞬间被删/移动）都会落到下面的 catch 里
             * fail++ —— 而 ok++ 已经执行过，于是同一张图 +1 成功又 +1 失败：
             * 底部「成功 N / 失败 M」之和大于总数，「剩余 X 张」还会算成负数。
             * 写盘成功就是成功，尺寸读不到就不显示。
             * （与第五轮 target-size 的「音视频成功数被算两遍」是同一类缺陷。） */
            try {
              const origSize = (await invoke(Channels.CHANNELS.FS.STAT, p)).size;
              const newSize = (await invoke(Channels.CHANNELS.FS.STAT, finalPath)).size;
              /* 这两次 STAT 期间也可能切页：补尺寸同样要看轮次，别写进复用页面。 */
              if (!cancelFlag && batchToken === batchRunSeq && preview.lastElementChild) {
                preview.lastElementChild.appendChild(h('span', { class: 'field-hint' }, `${fmtBytes(origSize)} → ${fmtBytes(newSize)}（${newSize <= origSize ? '-' : '+'}${Math.abs((1 - newSize / origSize) * 100).toFixed(0)}%）`));
              }
            } catch (e) { /* 尺寸读不到不影响这一张的成功判定 */ }
          } catch (e) {
            if (cancelFlag || batchToken !== batchRunSeq) break;
            fail++;
            preview.appendChild(div('form-row', h('span', { class: 'tag tag-red' }, '✗'), h('span', { style: { fontSize: '12px' } }, p), h('span', { class: 'field-err' }, e.message)));
          }
        }
        /* 旧轮收尾不能改写复用页面的状态：新一轮可能已经开始了。 */
        if (batchToken !== batchRunSeq) return;
        /* 【点了停止就不能说"完成"】停在第 3 张也报"处理完成"会让人以为整批都做了 */
        if (cancelFlag) {
          const leftN = paths.length - ok - fail;
          status.textContent = `已停止：成功 ${ok}，失败 ${fail}，剩余 ${leftN} 张未处理，已输出的文件在 ${outDir}`;
          toast(`已停止（已处理 ${ok + fail} 张，剩余 ${leftN} 张未处理）`, 'warn');
        } else {
          status.textContent = `完成：成功 ${ok}，失败 ${fail}，输出目录 ${outDir}`;
          toast(`处理完成（${ok} 成功 / ${fail} 失败）`, fail ? 'warn' : 'success');
        }
        } finally {
          // 无论成功、失败还是抛异常，都必须解锁列表并复位按钮状态，
          // 否则一次异常就让整个工具页永久不可用。
          /* 但只复位「自己这一代」：页面离开后新一轮已经开始的，这一步
           * 会把新一轮的 running/prog 一起清掉（旧轮还没真正结束）。 */
          if (batchToken === batchRunSeq) {
            running = false; prog.hide(); picker.setLocked(false); stopBtn.disabled = true;
          }
        }
      }
      /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
       * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
      const lcimg_batch = window.PageLifecycle
        ? window.PageLifecycle.create('img-batch', {
          onLeave() {
          cancelFlag = true;
          batchRunSeq++;
          try {
            stopBtn.disabled = true; prog.hide();
            /* 正在跑的那轮要在状态行说清“已停止”，不要留着上一张的进度文案。 */
            if (running) status.textContent = '已离开页面，批量处理已停止';
            /* 同 img-watermark：running / picker 锁必须复位，否则复用回来是死页 */
            running = false;
            picker.setLocked(false);
          } catch (e) {}
      
          },
        })
        : null;
      if (lcimg_batch) {
        window.App.onCleanup(() => lcimg_batch.leave());
      } else {
        /* 退回原实现 */
        window.App.onCleanup(() => {
        cancelFlag = true;
        batchRunSeq++;
        try {
          stopBtn.disabled = true; prog.hide();
          /* 正在跑的那轮要在状态行说清“已停止”，不要留着上一张的进度文案。 */
          if (running) status.textContent = '已离开页面，批量处理已停止';
          /* 同 img-watermark：running / picker 锁必须复位，否则复用回来是死页 */
          running = false;
          picker.setLocked(false);
        } catch (e) {}
      })
      };
      if (window.App.onEnter) {
        window.App.onEnter(() => {
          /* 复用回来：清掉离页临时文案，保留真正的完成/失败结果。 */
          try { if (/^已离开页面/.test(status.textContent || '')) status.textContent = ''; } catch (e) {}
        });
      }
      page.appendChild(div('card', div('card-title', '选择图片'), picker.el));
      page.appendChild(div('card', div('card-title', '处理参数'),
        div('form-row', h('span', { class: 'form-label' }, '尺寸'), h('span', { class: 'field-hint' }, '缩放%'), scaleIn, ' 或 宽', widthIn, '×高', heightIn,
          h('span', { class: 'field-hint' }, '（等比：只填一个）')),
        div('form-row', h('span', { class: 'form-label' }, '旋转'), rotateSel,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, '格式'), fmtSel,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, '质量'), qualityIn),
        div('form-row', h('span', { class: 'form-label' }, '输出'), outDirIn, pickOutBtn),
        div('form-row', btn('开始处理', 'btn-primary', run, 'send'), ' ', stopBtn, prog.el, status)));
      page.appendChild(div('card', div('card-title', '处理结果'), preview));
    }
  })
})();
