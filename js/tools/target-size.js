/* 模块：目标体积压缩 —— 按「压到指定大小」自动多轮逼近
 *
 * 与「图片压缩」「视频压制」的区别：
 *   那些工具的输入是「质量/CRF 参数」，用户要自己反复试才能命中某个体积；
 *   这个工具的输入是「目标大小上限」，内部自动迭代直到达标或确认做不到。
 *
 * 设计要点（借鉴 YourCatFileAssistant）：
 *   - 源文件本来就达标 → 直接另存，标「已符合上限」，不浪费画质
 *   - 最多 8 轮，每轮按实际结果收紧参数
 *   - 绝不截断时长、绝不删音轨凑体积
 *   - 进度最多 99%，提交成功才 100%
 *   - 处理中禁用导入与参数修改
 */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { register } = window.Registry;
  const { div, btn, toast, filePicker, fmtBytes, progressEl } = window.ui;
  /* eslint-disable-next-line no-unused-vars -- 解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。 */
  const { invoke, on, isDesktop } = window.api;
  const S = window.Status;   // 状态行语义状态（js/status.js）
  const MOD = 'media';

  const IMG_EXT = ['jpg', 'jpeg', 'png', 'webp', 'bmp'];
  const AV_EXT = ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'flv', 'wmv', 'ts', 'mp3', 'm4a', 'aac', 'wav', 'flac'];
  const extOf = (p) => String(p).split('.').pop().toLowerCase();
  const isImg = (p) => IMG_EXT.includes(extOf(p));
  const isAv = (p) => AV_EXT.includes(extOf(p));
  const TsSniff = window.TsSniff;
  const isTsFile = (p) => extOf(p) === 'ts';

  function loadImg(path) {
    /* 同 media/shared.js：async 作 Promise executor 会吞掉 executor 内的异常，
     * 导致 Promise 永不 settle。这里显式串起 IPC 与图片加载两条异步路径。 */
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(T('图片解码失败')));
      invoke(Channels.CHANNELS.FS.READ_FILE_B64, path)
        .then((r) => { img.src = window.MediaShared.imgDataUrl(path, r.b64); })
        .catch((e) => reject(e));
    });
  }

  const T = (zh, vars) => (typeof TT === 'function' ? TT('targetsize', zh, vars) : zh);
  register({ i18n: true,
    id: 'target-size',
    name: '目标体积压缩', nameEn: 'Target Size Compress',
    module: MOD,
    icon: 'target',
    desc: '压到指定大小：自动多轮逼近目标体积，图片与音视频通用', descEn: 'Compress images or video down to a target file size',
    keywords: ['目标', '体积', '压缩', '大小', 'mb', '瘦身', '限制'],
    render(page) {
      let files = [];
      let running = false;
      let tsCheckSeq = 0;
      let canceled = false;

      const picker = filePicker({
        text: T('拖入图片或音视频（可多选）'),
        filter: (x) => isImg(x) || isAv(x),
        onReject: (n) => toast(T('已忽略 {v0} 个不支持的类型（只收图片/音视频）', { v0: n }), 'warn'),
        beforeRemove: () => {
          if (running) { toast(T('正在处理中，请先等待完成或点停止'), 'warn'); return false; }
          return true;
        },
        onChange: (items) => {
          files = items.map((x) => x.path);
          const tsItems = items.filter((x) => isTsFile(x.path) && !x.virtual);
          if (!tsItems.length || !TsSniff) return;
          const seq = ++tsCheckSeq;
          (async () => {
            const bad = [];
            for (const it of tsItems) {
              const kind = await TsSniff.sniffPath(invoke, Channels.CHANNELS.FS.READ_RANGE, it.path);
              if (seq !== tsCheckSeq) return;
              if (kind === 'code') bad.push(it);
            }
            if (!bad.length) return;
            for (const it of bad) await picker.list.remove(it.path);
            const first = bad[0];
            toast(T('检测到 TypeScript 源代码（.ts），不是视频，已忽略：{v0}', { v0: first.name || first.path.split(/[\\/]/).pop() }), 'warn');
          })().catch(() => {});
        },
        rowEnd: (item, i, row) => {
          // 类型（图片/音视频）放进状态标签的 title，不再单独占一列 —— 行内横向空间要留给文件名
          const tag = h('span', {
            class: 'tag tag-gray ts-tag', style: { width: '64px', justifyContent: 'center' },
            title: isImg(item.path) ? T('图片') : T('音视频')
          }, T('等待中'));
          row.appendChild(tag);
          const bar = div('progress', { style: { width: '110px', flex: 'none' } });
          const fill = div('progress-fill'); fill.classList.add('ts-fill');
          bar.appendChild(fill);
          row.appendChild(bar);
          row.appendChild(h('span', { class: 'field-err ts-err', style: { fontSize: '11px', maxWidth: '200px' } }, ''));
        }
      });

      /* ---- 目标体积：快捷档位 或 指定 MB ---- */
      const tierSel = h('select', { class: 'select' });
      for (const t of [
        { id: 'large', name: T('大（原体积 80%）'), v: 'ratio:0.8' },
        { id: 'medium', name: T('中（原体积 50%）'), v: 'ratio:0.5' },
        { id: 'small', name: T('小（原体积 30%）'), v: 'ratio:0.3' },
        { id: 'tiny', name: T('超小（原体积 15%）'), v: 'ratio:0.15' }
      ]) tierSel.appendChild(h('option', { value: t.v }, t.name));
      const mbIn = h('input', { class: 'input input-sm mono', type: 'number', min: '0.1', step: '0.1', value: '10', style: { width: '90px' } });
      const modeRadios = [
        { id: 'ratio', label: T('按原体积比例') },
        { id: 'abs', label: T('指定大小（MB＝10⁶ 字节）') }
      ];
      let mode = 'ratio';
      const modeBox = div('form-row');
      for (const m of modeRadios) {
        const r = h('input', { type: 'radio', name: 'tsmode', class: 'radio' });
        r.checked = m.id === mode;
        r.addEventListener('change', () => {
          mode = m.id;
          tierSel.disabled = m.id !== 'ratio';
          mbIn.disabled = m.id !== 'abs';
        });
        modeBox.appendChild(h('label', { class: 'field-hint' }, r, ' ' + m.label));
      }
      tierSel.disabled = false;
      mbIn.disabled = true;

      const outDirIn = h('input', { class: 'input mono input-sm', placeholder: T('留空则输出到源文件旁的 hehe-target 目录'), style: { flex: '1' } });
      const pickOut = btn(T('选择…'), 'btn-sm btn-secondary', async () => {
        try {
          const r = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
          if (r && r[0] && page.isConnected !== false) outDirIn.value = r[0];
        } catch (e) { if (page.isConnected !== false) toast(window.api.errText(e), 'error'); }
      });

      const prog = progressEl(); prog.hide();
      const status = div('field-hint', '');
      const startBtn = btn(T('开始压缩'), 'btn-primary', run, 'send');
      const cancelBtn = btn(T('停止'), 'btn-danger-plain', () => {
        canceled = true;
        /* 分级：目标体积反复试压属 bg 档，离页后继续跑完。 */
        /* 【用户点停止 → 无条件杀】分级只用于「离页」（被动离开）；
         * 点停止是明确意图，留后台跑会让用户以为停了、其实还在写盘。 */
        if (runJobId) invoke(Channels.CHANNELS.JOB.KILL, runJobId).catch(() => {});
      }, 'square');
      cancelBtn.disabled = true;

      let runJobId = null;
      /* 【离开页面 = 请求停止，且界面必须解锁】
       * 原来 cleanup 只做 `if (runJobId) kill`，漏了两件事：
       *   ① 没有置 canceled —— 图片那一半是在渲染层循环里逐张编码写盘的，
       *      切页后循环照跑，整批图片全部落盘，而页面上既没有进度也没有停止入口；
       *   ② 没有解锁 —— 保活复用回来时 picker 仍是 locked/busy、「开始压缩」仍灰，
       *      要等后台那趟自己跑完才恢复，看起来就是"页面卡死"。
       * run() 里的 unlockUi 负责全部复位；它在 run 内定义（测试按 run 函数体锁定），
       * 这里只保存它的引用，cleanup 时调用同一个出口，不另写一份"只解一半"的复位。 */
      let unlockRef = null;
      let targetRunSeq = 0;
      /* 【音视频进度订阅只留一个槽位】
       * 原来每跑一次音视频就在 App.onCleanup 里再注册一个 unsub：跑 10 次
       * 就有 10 个闭包常驻（app.js 的 onCleanup 按引用去重，每次都是新函数，
       * 永远命中不了），离开页面时挨个调用已退订的函数。功能没问题，
       * 但页面寿命越长、跑得越多，这个队列越长。改成页面级登记一次，
       * 槽位里只放当前那一条订阅。 */
      let avUnsub = null;
      /* 【页面生命周期】走统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
      const lc = window.registerPageLifecycle
        ? window.registerPageLifecycle('target-size', {
          onLeave() {
            canceled = true;
            /* 离页让在飞的一趟立即失效：否则它回来后 token 仍相等，会把状态写回
             * 已摘除的 DOM，甚至弹出「全部完成/部分文件失败」的全局提示到别的页面。 */
            targetRunSeq++;
            /* 【这里不能套用"分级续跑"，必须无条件杀】
             * 本页的试压是**渲染层驱动的循环**：一次试压 = 一个 IPC 任务，
             * 循环在两次 await 之间检查 canceled。离页时 canceled 立刻为真，
             * 循环随即退出 —— 若这时按 tgt 的 long 档把任务"留着"，就留下一个
             * 没人跟进的孤儿：主进程继续往临时文件里写，渲染层不再收进度，
             * 完成后也没有任何代码去处理结果；页面上还写着"处理已停止"。
             * 这比"杀掉"糟得多（用户以为停了，磁盘上却有进程在写）。
             * 分级表里 tgt 仍是 long（任务本体确实费时，指示器该显示它），
             * 那条判据是给"能脱离页面驱动"的实现留的，不是给这里用的。 */
            if (runJobId) {
              invoke(Channels.CHANNELS.JOB.KILL, runJobId).catch(() => {});
              if (avUnsub) { try { avUnsub(); } catch (e) {} avUnsub = null; }
              runJobId = null;
            }
            /* 没有 runJobId 时保留订阅到首个事件：若 invoke 已发出但 accepted 尚在路上，
             * 回调的过期分支会拿 id 立刻 kill 并退订。 */
            /* 处理中离页：状态行也要跟着停，否则复用回来显示"处理中"但按钮已可用。 */
            try { if (running) S.set(status, 'left', T('已离开页面，处理已停止')); } catch (e) {}
            if (unlockRef) { try { unlockRef(); } catch (e) {} }
          },
        })
        : null;
      if (!lc && window.App && App.onCleanup) {
        App.onCleanup(() => {
          canceled = true;
          targetRunSeq++;
          /* 同上：循环驱动型任务，离页必须杀，留着就是孤儿。 */
          if (runJobId) {
            invoke(Channels.CHANNELS.JOB.KILL, runJobId).catch(() => {});
            if (avUnsub) { try { avUnsub(); } catch (e) {} avUnsub = null; }
            runJobId = null;
          }
          try { if (running) S.set(status, 'left', T('已离开页面，处理已停止')); } catch (e) {}
          if (unlockRef) { try { unlockRef(); } catch (e) {} }
        });
      }
      if (window.App && App.onEnter) {
        /* 复用回来：清掉离页临时状态，保留真正的完成/取消结果。 */
        App.onEnter(() => {
          try {
            if (S.get(status) === 'left') S.set(status, 'idle', T('上一次处理已停止，可重新开始'));
          } catch (e) {}
        });
      }

      /* 列表由 picker 渲染；这里只把后台事件映射回行上 */
      /* eslint-disable-next-line no-unused-vars -- refreshList 在本文件内没有调用点，但保留有实际用途：它是这个文件对外提供的能力之一，删掉会让读者以为功能不存在；而且已有测试按名字搜它，删名字要同步改断言。这类该由重构解决，不该顺手删。 */
      function refreshList() {
        files = picker.paths;
      }

      /**
       * @param {number} i
       * @param {{tagText?: any, tagClass?: any, pct?: any, rowText?: any}} row
       */
      function setRow(i, { tagText, tagClass, pct, rowText }) {
        const row = picker.list.rowAt(i);
        if (!row) return;
        const tag = row.querySelector('.ts-tag');
        const fill = row.querySelector('.ts-fill');
        const errEl = row.querySelector('.ts-err');
        if (tagText && tag) { tag.textContent = tagText; tag.className = 'tag ts-tag ' + (tagClass || 'tag-gray'); }
        if (pct != null && fill) fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
        if (rowText && errEl) errEl.textContent = rowText;
      }

      function targetOf(srcBytes) {
        if (mode === 'ratio') {
          const ratio = parseFloat(String(tierSel.value).split(':')[1]) || 0.5;
          return Math.max(1, Math.floor(srcBytes * ratio));
        }
        const mb = parseFloat(mbIn.value);
        if (!(mb > 0)) return 0;
        /* 【这里刻意用 1 MB = 1,000,000 字节（10^6），与项目 fmtBytes 的 1024² 不同】
         * 理由：这个工具的语义是"把文件压到某个大小"，而用户心里那个数来自
         * 各个平台的上传限制（多数站点按 10^6 标 MB）。10 MB 若按 1024² 算
         * 是 10,485,760 字节，会超过对方"不超过 10MB"的判定而上传失败。
         * 所以换算口径是**跟着对方的限制走**，不是项目内部显示口径。
         * 代价：界面上的「MB」与结果列表里 fmtBytes 显示的 MiB 数字对不上
         * （填 10 MB、结果却显示 9.5 MiB）。这不是 bug，是两种单位，
         * 所以界面上必须把单位标清楚 —— 见 mbIn 的 placeholder / label。 */
        return Math.floor(mb * 1000000);
      }

      /* ---- 单张图片的多轮逼近（在渲染层用 canvas 完成） ---- */
      async function compressImage(path, targetBytes, outDir, rowIdx) {
        const img = await loadImg(path);
        const srcBytes = (await invoke(Channels.CHANNELS.FS.STAT, path)).size;
        if (canceled) return { ok: false, err: T('已取消') };
        const name = path.split(/[\\/]/).pop();
        const base = name.replace(/\.[^.]+$/, '');
        const ext = extOf(name);
        const outExt = (ext === 'png') ? 'png' : 'jpg'; // PNG 保留 alpha，其余转 JPG 更好压
        if (srcBytes <= targetBytes) {
          // 已达标：直接另存，不重编码
          const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, path);
          if (canceled) return { ok: false, err: T('已取消') };
          const dst = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, outDir + '/' + name);
          if (canceled) return { ok: false, err: T('已取消') };
          await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, dst, r.b64);
          if (canceled) {
            try { await invoke(Channels.CHANNELS.FS.OWN_DELETE, dst); } catch (e) {}
            return { ok: false, err: T('已取消') };
          }
          return { ok: true, out: dst, srcSize: srcBytes, outSize: srcBytes, alreadyFits: true, rounds: 0 };
        }
        /* 【画布尺寸闸门】只有需要真正重编码时才建 canvas；已达标的小文件
         * 上面已经直接另存，不该因为原图尺寸大而被误拒。
         * 超大图会在建 canvas 时吃光渲染内存（窗口白屏），先按与图片压缩页
         * 相同的口径挡下，文案给出可操作的下一步。 */
        const iw = Math.max(1, img.naturalWidth || 1);
        const ih = Math.max(1, img.naturalHeight || 1);
        if (iw > 32767 || ih > 32767 || iw * ih > 268435456) {
          return { ok: false, err: T('图片尺寸 {v0}×{v1} 过大（单边上限 32767 / 面积上限 2.68 亿像素），请先用「图片压缩」缩小再压缩到目标大小', { v0: iw, v1: ih }) };
        }
        const tmpDir = outDir; // 候选也写同目录，最终成功后改名；这里直接按轮次生成不同文件名
        let lastBytes = 0, lastErr = '';
        for (let round = 0; round < 8; round++) {
          if (canceled) return { ok: false, err: T('已取消') };
          const plan = await invoke(Channels.CHANNELS.TARGET.PLAN_IMAGE, { round });
          if (canceled) return { ok: false, err: T('已取消') };
          const scale = plan.scale || 1;
          const cw = Math.max(1, Math.round(img.naturalWidth * scale));
          const ch = Math.max(1, Math.round(img.naturalHeight * scale));
          const canvas = document.createElement('canvas');
          canvas.width = cw; canvas.height = ch;
          const ctx = window.Canvas2d.get(canvas);
          if (outExt === 'jpg') { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, cw, ch); }
          ctx.drawImage(img, 0, 0, cw, ch);
          const mime = outExt === 'png' ? 'image/png' : 'image/jpeg';
          const dataUrl = canvas.toDataURL(mime, plan.quality);
          const b64 = String(dataUrl).split(',')[1] || '';
          if (!b64) { lastErr = T('canvas 编码失败'); break; }
          // 先写候选，量体积，再决定去留
          const cand = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, tmpDir + '/' + base + `(ts${round}).${outExt}`);
          if (canceled) return { ok: false, err: T('已取消') };
          await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, cand, b64);
          if (canceled) {
            try { await invoke(Channels.CHANNELS.FS.OWN_DELETE, cand); } catch (e) {}
            return { ok: false, err: T('已取消') };
          }
          const bytes = (await invoke(Channels.CHANNELS.FS.STAT, cand)).size;
          if (canceled) {
            try { await invoke(Channels.CHANNELS.FS.OWN_DELETE, cand); } catch (e) {}
            return { ok: false, err: T('已取消') };
          }
          lastBytes = bytes;
          const verdict = await invoke(Channels.CHANNELS.TARGET.EVAL_IMAGE, { outBytes: bytes, targetBytes, round });
          if (canceled) {
            try { await invoke(Channels.CHANNELS.FS.OWN_DELETE, cand); } catch (e) {}
            return { ok: false, err: T('已取消') };
          }
          if (verdict.ok) {
            // 达标：改成正式名
            const dst = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, tmpDir + '/' + base + '.' + outExt);
            // rename 可能因跨卷/占用失败，此时文件还在候选名上——
            // 必须如实返回实际路径，否则界面给出一个不存在的输出文件
            // 【走 OWN_RENAME】候选文件是本工具自己刚写的，不该被「文件删除」
            // 高危门禁挡住（默认关闭时这里必然失败，输出名会永远带着 (tsN) 后缀）。
            let finalPath = dst;
            try { await invoke(Channels.CHANNELS.FS.OWN_RENAME, cand, dst); }
            catch (e) { finalPath = cand; }
            if (canceled) {
              try { await invoke(Channels.CHANNELS.FS.OWN_DELETE, finalPath); } catch (e) {}
              return { ok: false, err: T('已取消') };
            }
            return { ok: true, out: finalPath, srcSize: srcBytes, outSize: bytes, rounds: round + 1 };
          }
          /* 没达标的候选是自己刚写的，走 OWN_DELETE（不进门禁）；
           * 失败也无所谓 —— 下一轮会换新名字，tmpDir 在任务结束时会整体清掉。 */
          try { await invoke(Channels.CHANNELS.FS.OWN_DELETE, cand); } catch (e) {}
          setRow(rowIdx, { pct: ((round + 1) / 8) * 99 });
          if (verdict.done) { lastErr = verdict.reason || T('未能压到目标体积'); break; }
        }
        return { ok: false, err: lastErr || T('未能压到目标体积（最后 {v0}）', { v0: fmtBytes(lastBytes) }) };
      }

      async function run() {
        if (running) return;
        if (!files.length) return toast(T('请先选择文件'), 'warn');
        if (mode === 'abs' && !(parseFloat(mbIn.value) > 0)) return toast(T('请输入有效的目标大小（MB，1 MB = 1,000,000 字节）'), 'warn');

        running = true; canceled = false;
        /* 【per-run 序号】cleanup 会替在飞的那一趟解锁；用户回来可以立刻再压一批。
         * 没有序号的话：旧那趟在 COMPRESS_AV 返回后会继续写状态行、把 canceled 改回去，
         * 它的 finally 还会把**新那趟**的 running/按钮/picker 锁全复位。 */
        const runToken = ++targetRunSeq;
        startBtn.disabled = true; cancelBtn.disabled = false;
        picker.dz.classList.add('busy');
        prog.show(); S.set(status, 'running', T('准备中…'));
        picker.setLocked(true);

        /* 【解锁必须走同一个出口】
         * 这几个状态（running / 按钮 / picker 锁 / busy 样式 / 进度条）
         * 在**每一条**退出路径上都要配对复位。原来 finally 里配了一组，
         * 但「创建输出目录失败」那条 return 在进入 try 之前，只复位了
         * running/startBtn/cancelBtn/prog —— 忘了 picker.setLocked(false)
         * 和 dz 的 busy。
         * locked 为真时 add/remove/clear/拖放全被拦（js/ui.js 的守卫），
         * 用户就卡在一个既加不了文件、也清不掉列表的页面上，只能重开工具页。
         * 收成一个函数，早退和 finally 都调它，避免下次再加路径时又漏一处。 */
        function unlockUi() {
          running = false;
          startBtn.disabled = false; cancelBtn.disabled = true;
          picker.setLocked(false);
          picker.dz.classList.remove('busy');
          runJobId = null;
        }
        unlockRef = unlockUi;

        // 分组：图片走渲染层逐轮编码；音视频整体交给主进程
        const imgs = files.filter(isImg);
        const avs = files.filter(isAv);
        const outDirBase = outDirIn.value.trim() || (window.PathText.dirname(files[0]) + '/hehe-target');
        try { await invoke(Channels.CHANNELS.FS.MKDIR, outDirBase); } catch (e) {
          /* 建目录的 await 期间可能已经切页；迟到的失败不能弹到新页面，也不能复位新一轮。 */
          if (runToken !== targetRunSeq) return;
          unlockUi();
          setTimeout(() => { if (!running) prog.hide(); }, 800);
          return toast(T('创建输出目录失败：') + (window.api.errText ? window.api.errText(e) : e.message), 'error');
        }

        let okCount = 0, failCount = 0;
        const failures = [];

        try {
          /* ---- 图片：逐个多轮逼近 ---- */
          for (let k = 0; k < imgs.length; k++) {
            if (canceled || runToken !== targetRunSeq) break;
            const idx = files.indexOf(imgs[k]);
            setRow(idx, { tagText: T('压缩中'), tagClass: 'tag-orange' });
            S.set(status, 'running', T('处理中 {v0}/{v1}（图片）', { v0: k + 1, v1: imgs.length }));
            try {
              const srcSize = (await invoke(Channels.CHANNELS.FS.STAT, imgs[k])).size;
              const target = targetOf(srcSize);
              const r = await compressImage(imgs[k], target, outDirBase, idx);
              if (r.ok) {
                okCount++;
                setRow(idx, {
                  tagText: r.alreadyFits ? T('已达标') : T('✓ 完成'),
                  tagClass: r.alreadyFits ? 'tag-blue' : 'tag-green',
                  pct: 100,
                  rowText: `${fmtBytes(r.srcSize)} → ${fmtBytes(r.outSize)}`
                });
              } else if (canceled && r.err === T('已取消')) {
                setRow(idx, { tagText: T('已停止'), tagClass: 'tag-gray', pct: 100, rowText: T('已停止') });
              } else {
                failCount++; failures.push(`${imgs[k]}: ${r.err}`);
                setRow(idx, { tagText: T('✗ 失败'), tagClass: 'tag-red', rowText: r.err });
              }
            } catch (e) {
              if (canceled) {
                setRow(idx, { tagText: T('已停止'), tagClass: 'tag-gray', pct: 100, rowText: T('已停止') });
              } else {
                failCount++; failures.push(`${imgs[k]}: ${window.api.errText(e)}`);
                setRow(idx, { tagText: T('✗ 失败'), tagClass: 'tag-red', rowText: e.message });
              }
            }
          }

          /* ---- 音视频：主进程内部完成 8 轮逼近，这里只订阅进度 ---- */
          if (avs.length && !canceled && runToken === targetRunSeq) {
            let ratio = 0.5, targetBytes = 0;
            if (mode === 'ratio') ratio = parseFloat(String(tierSel.value).split(':')[1]) || 0.5;
            else targetBytes = Math.floor(parseFloat(mbIn.value) * 1000000);

            /* 【这里用的是默认（宽松）模式，第三个参数本来就不传】
             * 【seenId 已删除】原实现是「只要以 tgt 开头」的宽松前缀 + 自己维护
             * seenId 严格比对；现在由 JobPrefix.subscribe 内部的 claimedId 承接，
             * 语义等价。
             * 【注释曾经写错】上一版注释说"用 subscribe('tgt', ..., {mode:'loose'})"，
             * 但实际调用没传第三个参数 —— 注释与实现不一致，读代码的人会以为
             * 有个显式开关而去找它。
             * 为什么保持默认（宽松）而不是显式改成 strict：主进程的 tgt 任务 id
             * 形态若变了（例如将来带横杠），strict 会静默失效、一条事件都收不到；
             * 宽松前缀 + claimedId 认领对这种变化是稳的。 */
            if (avUnsub) { try { avUnsub(); } catch (e) {} avUnsub = null; }
            const unsub = window.JobPrefix.subscribe('tgt', (d) => {
              if (runToken !== targetRunSeq) {
                if (d && d.id) invoke(Channels.CHANNELS.JOB.KILL, d.id).catch(() => {});
                try { unsub(); } catch (e) {}
                if (avUnsub === unsub) avUnsub = null;
                return;
              }
              try {
                /* 【必须在这里认领 runJobId】
                 * 主进程的 TARGET.COMPRESS_AV 是**阻塞式** handler：它把整轮
                 * 8 次逼近跑完才 resolve，而 runJobId = r.id 写在 await 之后。
                 * 于是整个压缩期间 runJobId 恒为 null：
                 *   · 停止按钮只置 canceled=true，不会发 job:kill，ffmpeg 继续跑；
                 *   · 切页 cleanup 里的 if (runJobId) 也不执行；
                 *   · 最后界面显示「已停止：成功 N」，与磁盘上多出来的文件不符。
                 * 认领之后停止与切页都能立刻拿到 id（av-convert / video-press /
                 * video-trim 三处早就是这个写法，这里是唯一漏掉的一处）。 */
                if (!runJobId) runJobId = d.id;
                if (runJobId && d.id !== runJobId) return;
                /* 点「停止」时 accepted 可能还在路上：拿到 id 后补发一次真正 kill。 */
                if (canceled) { invoke(Channels.CHANNELS.JOB.KILL, runJobId).catch(() => {}); return; }
                const j = JSON.parse(d.data);
                const idx = avs[j.i] ? files.indexOf(avs[j.i]) : -1;
                if (idx < 0) return;
                if (j.stage === 'probe') { setRow(idx, { tagText: T('分析中'), tagClass: 'tag-orange' }); return; }
                if (j.pct != null) setRow(idx, { pct: j.pct });
                if (j.done) {
                  /* 【这里只改视觉，不计数】
                   * 主进程对每个文件既发 done 事件、又在 resolve 时把它放进 results，
                   * 两处都 ++ 就是双计：压 1 个文件、界面报「成功 2」，
                   * toast 还说"全部完成，共 2 个"。计数只认下面 results 那一段
                   * （它是权威结果，且事件丢失时不会漏记）。 */
                  if (j.canceled) setRow(idx, { tagText: T('已停止'), tagClass: 'tag-gray', pct: 100, rowText: T('已停止') });
                  else setRow(idx, { tagText: j.ok ? T('✓ 完成') : T('✗ 失败'), tagClass: j.ok ? 'tag-green' : 'tag-red', pct: 100 });
                }
              } catch (e) {}
            });
            avUnsub = unsub;
            try {
              S.set(status, 'running', T('处理中（音视频 {v0} 个）…', { v0: avs.length }));
              const r = await invoke(Channels.CHANNELS.TARGET.COMPRESS_AV, {
                items: avs, outDir: outDirBase,
                targetBytes, mode, ratio
              });
              /* 离页后这一趟立刻失效：不认领结果、不写旧 DOM，也不弹全局提示。 */
              if (runToken !== targetRunSeq) return;
              runJobId = r.id;
              /* 【计数唯一来源】这里的 results 是主进程的权威结论：
               * 每个文件的 ok / outSize / rounds / err 都在里面。 */
              for (const item of r.results || []) {
                const idx = files.indexOf(item.input);
                if (idx < 0) continue;
                if (item.ok) {
                  okCount++;
                  const already = item.alreadyFits;
                  setRow(idx, {
                    tagText: already ? T('已达标') : T('✓ 完成'),
                    tagClass: already ? 'tag-blue' : 'tag-green', pct: 100,
                    rowText: T('{v0} → {v1}（{v2} 轮）', { v0: fmtBytes(item.srcSize), v1: fmtBytes(item.outSize), v2: item.rounds })
                  });
                } else if (item.canceled) {
                  setRow(idx, { tagText: T('已停止'), tagClass: 'tag-gray', pct: 100, rowText: T('已停止') });
                } else {
                  failCount++;
                  setRow(idx, { tagText: T('✗ 失败'), tagClass: 'tag-red', rowText: item.err || '' });
                  if (item.err) failures.push(`${item.input}: ${item.err}`);
                }
              }
              if (r.canceled) canceled = true;
            } catch (e) {
              /* 被取代的那一趟不弹错（任务多半是 cleanup 杀掉的） */
              if (runToken === targetRunSeq) {
                toast(T('音视频压缩失败：') + (window.api.errText ? window.api.errText(e) : e.message), 'error');
                failCount += avs.length;
              }
            } finally { try { unsub(); } catch (e) {} if (avUnsub === unsub) avUnsub = null; }
          }
          /* 这一趟已被取代（切页后又开了一批）：界面属于新那趟，不再写 */
          if (runToken !== targetRunSeq) return;

          if (canceled) {
            for (let i = 0; i < files.length; i++) {
              const row = picker.list.rowAt(i);
              if (!row) continue;
              const tag = row.querySelector('.ts-tag');
              if (tag && /tag-(red|green|blue)/.test(tag.className)) continue;
              const fill = row.querySelector('.ts-fill');
              if (fill && parseFloat(fill.style.width) >= 100) continue;
              setRow(i, { tagText: T('已停止'), tagClass: 'tag-gray', pct: 100, rowText: T('已停止') });
            }
          }
          prog.set(100);
          /* 【「已请求停止」不等于「已停止」】
           * 原来这里写「已停止：成功 N」，但：
           *   · 停止只是发 job:kill 并置 canceled，ffmpeg 可能正在处理当前文件；
           *   · 已经完成的文件是**真的**在磁盘上，不会因为停止而回滚。
           * 一句话把两件事混起来，用户会以为停在了一个干净的状态，
           * 去核对磁盘时发现多出若干文件，反而更困惑。
           * 现在如实说明：请求已发出，已完成的保留。 */
          if (canceled) S.set(status, 'cancelled', T('已请求停止，已完成的文件仍保留：成功 {v0}，失败 {v1}', { v0: okCount, v1: failCount }));
          else S.set(status, 'done', T('完成：成功 {v0}，失败 {v1}，输出到 {v2}', { v0: okCount, v1: failCount, v2: outDirBase }));

          if (canceled) toast(T('已停止：已完成 {v0} 个文件仍保留', { v0: okCount }), 'warn');
          else if (failCount === 0) toast(okCount ? T('全部完成，共 {v0} 个', { v0: okCount }) : T('没有可处理的文件'), 'success');
          else if (failures.length) window.ui.alertBox(failures.join('\n'), T('部分文件未能压到目标体积'));
        } finally {
          if (runToken === targetRunSeq) { unlockUi(); unlockRef = null; }
          setTimeout(() => { if (!running) prog.hide(); }, 800);
        }
      }

      /* ---- 页面组装 ---- */
      page.appendChild(div('card', div('card-title', T('选择文件')), picker.el));
      const targetCard = div('card', div('card-title', T('目标体积')),
        modeBox,
        div('form-row', h('span', { class: 'form-label' }, T('比例')), tierSel, ' ',
          h('span', { class: 'form-label' }, T('大小')), mbIn, h('span', { class: 'field-hint' }, 'MB')),
        div('field-hint', T('「按比例」= 每个文件各自按原体积的比例计算上限；「指定大小」= 每个文件都不超过该 MB。两者都是单文件上限，不是整批总和。')),
        div('field-hint', T('音视频采用两遍编码：先完整分析一遍画面复杂度，再按目标码率精确分配，因此体积更贴近上限（同体积下画质更好）。代价是分析阶段要额外过一遍文件，大文件会稍久。')));
      const outCard = div('card', div('card-title', T('输出位置')), div('form-row', outDirIn, pickOut));
      const runCard = div('card', div('card-title', T('执行')), div('form-row', startBtn, ' ', cancelBtn, prog.el), status);
      page.appendChild(targetCard);
      page.appendChild(outCard);
      page.appendChild(runCard);
    }
  });
})();
