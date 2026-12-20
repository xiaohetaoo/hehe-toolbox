/* 模块：多媒体处理 —— img-compress（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { register } = window.Registry;
  const { div, btn, toast, filePicker, fmtBytes, progressEl } = window.ui;
  const { invoke } = window.api;
  const S = window.Status;   // 状态行语义状态（js/status.js）
  const MOD = 'media';
  const { isImgPath, IMG_FILTER, loadImg } = window.MediaShared;
  /* canvas 的单边/总面积上限（与「图片拼接」同一口径）。超过这个量级时
   * drawImage/toDataURL 不会报错，而是直接吃掉 1GB 级内存，渲染进程白屏；
   * 必须在建 canvas 之前挡下来。 */
  const MAX_CANVAS_SIDE = 32767;
  const MAX_CANVAS_AREA = 268435456;

const T = (zh, vars) => (typeof TT === 'function' ? TT('imgcompress', zh, vars) : zh);
register({ i18n: true,
    id: 'img-compress', name: '图片压缩', nameEn: 'Image Compress', module: MOD, icon: 'image',
    desc: '智能压缩 / 指定质量 / 压到目标体积，JPG·WebP·PNG 输出与前后大小对比', descEn: 'Shrink images with a quality slider and a size target',
    keywords: ['压缩', '图片', '体积', 'webp', '缩小', '瘦身'],
    render(page) {
      /* 文件清单/删除由 filePicker 负责；压缩进度与前后体积直接写回列表行 */
      const modeSel = h('select', { class: 'select input-sm' },
        h('option', { value: 'smart' }, T('智能压缩（推荐）')),
        h('option', { value: 'target' }, T('压到目标体积')),
        h('option', { value: 'quality' }, T('指定质量')));
      /* 【默认质量可配置】设置 → 通用 → 图片压缩默认质量（10~100）。
       * 取不到时用规格默认值 80 —— Prefs.get 保证不会返回 undefined。 */
      const defQuality = (window.Prefs && window.Prefs.get('imgCompressQuality')) || 80;
      const qualityIn = h('input', { type: 'number', class: 'input input-sm', value: String(defQuality), min: '10', max: '100', style: { width: '70px' } });
      const targetIn = h('input', { type: 'number', class: 'input input-sm', value: '200', min: '5', style: { width: '80px' }, title: T('每张压到不超过该体积（KB），质量逐级自动降低') });
      const maxWIn = h('input', { type: 'number', class: 'input input-sm', placeholder: T('不限'), style: { width: '70px' }, title: T('最大宽度（px），超出等比缩小') });
      const fmtSel = h('select', { class: 'select input-sm' },
        h('option', { value: 'smart' }, T('智能（透明→WebP，其余→JPG）')),
        h('option', { value: 'image/jpeg' }, 'JPG'),
        h('option', { value: 'image/webp' }, 'WebP'),
        h('option', { value: 'image/png' }, 'PNG'));
      const outDirIn = h('input', { class: 'input input-sm', placeholder: T('输出目录（留空 = 原图目录/hehe-compressed）'), style: { flex: '1' } });
      const pickOutBtn = btn(T('选择…'), 'btn-sm btn-secondary', async () => {
        try {
          const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
          if (d && d[0]) outDirIn.value = d[0];
        } catch (e) {
          if (outDirIn.isConnected) toast(T('打开目录选择框失败：') + String((e && e.message) || e), 'error');
        }
      });
      /* 【PNG + 指定质量是个空转组合，要当面说清】
       * canvas.toDataURL('image/png', q) 会**忽略** quality：所有 q 值产出的字节
       * 完全一样（本文件「目标体积」分支的注释也写了这一点）。可「指定质量」
       * 模式下选 PNG 时，滑杆照样可调、界面照样说按质量压 —— 用户调到 10
       * 发现体积一点没变（甚至比原图更大），只会以为工具坏了。
       * 这里在 PNG 时禁用滑杆并把原因写在该行右侧，给出可行的两条路。 */
      const pngQualityHint = h('span', { class: 'field-hint', style: { fontSize: '11px' } }, '');
      const refreshMode = () => {
        const pngAtQuality = fmtSel.value === 'image/png' && modeSel.value === 'quality';
        qualityIn.disabled = modeSel.value !== 'quality' || pngAtQuality;
        targetIn.disabled = modeSel.value !== 'target';
        pngQualityHint.textContent = pngAtQuality
          ? T('PNG 是无损格式，质量数值对体积无效：要变小请改用「压到目标体积」，或把输出格式改为 WebP / JPG')
          : '';
      };
      modeSel.addEventListener('change', refreshMode);
      fmtSel.addEventListener('change', refreshMode);
      refreshMode();
      const picker = filePicker({
        text: T('拖入或选择要压缩的图片（可多选）'),
        filters: [IMG_FILTER],
        filter: isImgPath,
        onReject: (n) => toast(T('已忽略 {v0} 个非图片文件', { v0: n }), 'warn'),
        beforeRemove: () => {
          if (running) { toast(T('压缩进行中，请先等待完成再修改文件列表'), 'warn'); return false; }
          return true;
        },
        rowEnd: (item, i, row) => {
          row.appendChild(h('span', { class: 'comp-size field-hint', style: { fontSize: '11px' } }, '…'));
          row.appendChild(h('span', { class: 'tag tag-gray', style: { minWidth: '64px', justifyContent: 'center' } }, T('待压缩')));
          row.appendChild(h('span', { class: 'field-err comp-err', style: { fontSize: '11px', maxWidth: '200px' } }, ''));
        }
      });
      const prog = progressEl(); prog.hide();
      const status = h('span', { class: 'field-hint' }, '');
      let running = false;
      let cancelFlag = false;
      /* 【per-run 序号 + 页面级清理】图片压缩原来是**唯一没有注册任何
       * onCleanup 的批量工具**：用户切页后循环继续跑，逐张读图、编码、
       * 写盘，而页面上既没有进度也没有停止入口。
       * 现在两点收口：
       *   ① cleanup 置 cancelFlag（循环每个文件开头检查它，见 run 的 for），
       *      所以"离开后不得再写新文件"；
       *   ② 递增序号让在飞的 run() 在下一个检查点退出（并在 finally
       *      只管自己那一代，不碰新界面的按钮）。 */
      let imgRunSeq = 0;
      let pageProg = null;
      function pageCleanup() {
        imgRunSeq++;
        cancelFlag = true;
        running = false;
        try {
          startBtn.disabled = false; stopBtn.disabled = true;
          picker.setLocked(false);
          if (pageProg) pageProg.hide();
          if (S.get(status) === 'running') S.set(status, 'left', T('已离开页面，压缩已停止'));
        } catch (e) {}
      }
      /* 【页面生命周期】离页/回页的「作废 + 清理」交给 lib/page-lifecycle。
       * 本页没有可 kill 的 job（纯渲染层编码），只用到它的判废能力。
       * pageCleanup 仍保留 —— 界面复位是本页特有的，page 不该知道 UI 细节。
       * 模块没加载时直接挂 pageCleanup，行为与迁移前完全一致。 */
            /* 变量名用 lc 而非 page：render(page) 的参数已经叫 page。 */
      /* 【onEnter 必须写进 opts】这里原来是 if (lc) / else 两分支互斥：
       * lc 分支只调 lc.enter()，而 create() 没传 onEnter —— 于是「复用回来
       * 清掉'已离开页面'文案」只在模块未加载的 else 分支里存在。
       * 正常路径（模块已加载）离开再回来，状态行会一直停在
       * 「已离开页面，压缩已停止」，用户以为还得再点一次才开始。 */
      const lc = window.PageLifecycle
        ? window.PageLifecycle.create('img-compress', {
          onLeave: pageCleanup,
          onEnter() {
            try { if (!running) { startBtn.disabled = false; stopBtn.disabled = true; } } catch (e) {}
            try { if (S.get(status) === 'left') S.clear(status); } catch (e) {}
            /* 【复用回来必须重注册快捷键】页面内快捷键是全局单表，切页时
             * 会被清空（见 app.js 的 renderContent）；而 keepalive 复用走的是
             * 恢复 DOM，不重跑 render，于是「回来以后 Ctrl+Enter 没反应」。
             * register 本身幂等（后写覆盖先写），重复调用无副作用。 */
            try { registerHotkeys(); } catch (e) {}
          },
        })
        : null;
      if (lc) {
        window.App.onCleanup(() => lc.leave());
        if (window.App.onEnter) window.App.onEnter(() => lc.enter());
      } else {
        window.App.onCleanup(pageCleanup);
        if (window.App.onEnter) {
          window.App.onEnter(() => {
            try { if (!running) { startBtn.disabled = false; stopBtn.disabled = true; } } catch (e) {}
            try { if (S.get(status) === 'left') S.clear(status); } catch (e) {}
            try { registerHotkeys(); } catch (e) {}
          });
        }
      }
      const startBtn = btn(T('开始压缩'), 'btn-primary', run, 'send');
      const stopBtn = btn(T('停止'), 'btn-danger-plain', () => { cancelFlag = true; stopBtn.disabled = true; }, 'square');
      stopBtn.disabled = true;

      /* 【页面内快捷键】批量压缩是"设好参数→点开始→等"的流程，
       * 用键盘启动比去够鼠标快得多。只注册本页生效的键。
       * 放成函数是因为它要被调两次：render 时一次、复用回来时一次。 */
      function registerHotkeys() {
        if (!window.PageHotkeys) return;
        window.PageHotkeys.register('img-compress', [
          {
            id: 'start',
            combo: 'Ctrl+Enter',
            label: T('开始压缩'),
            run: () => { if (!startBtn.disabled) startBtn.click(); },
          },
          {
            id: 'stop',
            /* 用 Ctrl+Shift+Enter 而不是 Ctrl+Escape（后者是系统保留键，
             * 到不了应用）或 Ctrl+.（标点不在识别表里，注册会被拒）。 */
            combo: 'Ctrl+Shift+Enter',
            label: T('停止压缩'),
            run: () => { if (!stopBtn.disabled) stopBtn.click(); },
          },
        ]);
      }

      function hasAlpha(img) {
        const c = document.createElement('canvas');
        const w = c.width = Math.min(img.naturalWidth || 1, 64), hh = c.height = Math.min(img.naturalHeight || 1, 64);
        const ctx = window.Canvas2d.get(c);
        ctx.drawImage(img, 0, 0, w, hh);
        const d = ctx.getImageData(0, 0, w, hh).data;
        for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
        return false;
      }
      function dataUrlBytes(du) { return Math.floor(du.length * 3 / 4); }
      /* 【编码必须异步】toDataURL 是**同步**编码：一张 1200 万像素的 PNG
       * 要 200~400ms，target 模式一轮最多重编码 6 次，整批几十张时界面
       * 会连续卡住好几秒（进度条不动、停止按钮点不动）。
       * toBlob 把编码交给 Chromium 的后台线程，主线程只等回调；
       * 再用 FileReader 转回 data URL，下游的体积判定与写盘逻辑一行不用改
       * （data URL 长度与 toDataURL 同源同算法，字节数一致）。
       * toBlob 不可用或返回 null 时回退同步 toDataURL，保证功能不丢。 */
      function canvasToDataUrl(canvas, mime, q) {
        return new Promise((resolve, reject) => {
          if (typeof canvas.toBlob !== 'function') {
            try { resolve(canvas.toDataURL(mime, q)); } catch (e) { reject(e); }
            return;
          }
          canvas.toBlob((blob) => {
            if (!blob) {
              try { resolve(canvas.toDataURL(mime, q)); } catch (e) { reject(e); }
              return;
            }
            const fr = new FileReader();
            fr.onload = () => resolve(String(fr.result || ''));
            fr.onerror = () => reject(new Error(T('编码结果读取失败')));
            fr.readAsDataURL(blob);
          }, mime, q);
        });
      }
      function drawTo(img, mime, q, dimScale, maxW) {
        /* maxW 由开跑时的参数快照传入：编码期间用户改「最大宽」不能让同一张图
         * 的几轮试探用不同尺寸，也不能让后半批参数漂移。 */
        const mw = maxW || 0;
        let w = img.naturalWidth * (dimScale || 1), h2 = img.naturalHeight * (dimScale || 1);
        if (mw && w > mw) { h2 = h2 * mw / w; w = mw; }
        w = Math.max(1, Math.round(w)); h2 = Math.max(1, Math.round(h2));
        if (w > MAX_CANVAS_SIDE || h2 > MAX_CANVAS_SIDE || w * h2 > MAX_CANVAS_AREA) {
          throw new Error(T('输出尺寸 {v0}×{v1} 过大，请填写较小的「最大宽」或先缩小原图', { v0: w, v1: h2 }));
        }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h2;
        const ctx = window.Canvas2d.get(canvas);
        if (mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h2); }
        ctx.drawImage(img, 0, 0, w, h2);
        return canvasToDataUrl(canvas, mime, q);
      }
      async function encodeTarget(img, mime, targetKB, maxW) {
        const target = Math.max(5, targetKB) * 1024;

        /* PNG 是无损格式：canvas.toDataURL('image/png', q) 的 quality 参数**会被忽略**，
         * 所有 q 值产出的字节数完全相同。原来的二分调质量对 PNG 完全无效，
         * 结果就是「无论怎么调都超目标，一路降到底」。
         * 所以 PNG 走**尺寸逼近**：按体积与像素数的平方关系估算缩放比，再微调几轮。 */
        if (mime === 'image/png') {
          return encodeTargetBySize(img, mime, target, maxW);
        }

        let dimScale = 1;
        for (let round = 0; round < 4; round++) {
          let lo = 5, hi = 95, best = null, bestSize = Infinity;
          while (lo <= hi) {
            const q = Math.round((lo + hi) / 2);
            const du = await drawTo(img, mime, q / 100, dimScale, maxW);
            const size = dataUrlBytes(du);
            if (size <= target) { if (best === null || size > bestSize) { best = du; bestSize = size; } lo = q + 1; }
            else hi = q - 1;
          }
          if (best) return best;
          if (round === 3) return drawTo(img, mime, 0.05, dimScale, maxW);
          dimScale *= 0.7;
        }
      }

      /* 按尺寸逼近体积：体积近似正比于像素数（无损格式下尤其成立）。
       * 先算理论缩放，再二分微调，最多 6 轮。 */
      async function encodeTargetBySize(img, mime, target, maxW) {
        const w0 = img.naturalWidth || img.width;
        const h0 = img.naturalHeight || img.height;
        let scale = 1;
        let best = null, bestSize = Infinity;

        for (let round = 0; round < 6; round++) {
          const w = Math.max(1, Math.round(w0 * scale));
          const h = Math.max(1, Math.round(h0 * scale));
          const du = await drawTo(img, mime, 1, scale, maxW);
          const size = dataUrlBytes(du);
          if (size <= target) {
            // 达标：记录当前结果，然后尝试**放大**一点以更贴近上限（画质更好）
            if (size > bestSize || best === null) { best = du; bestSize = size; }
            /* 已经在原尺寸且达标：再放大也只会被夹回 1，旧写法会原地重编码
             * 最多 6 次（大 PNG 每次几百毫秒），纯属白烧 CPU。 */
            if (scale >= 1) break;
            scale *= 1.15;
            if (scale > 1) scale = 1;
            else if (best && bestSize >= target * 0.95) break;
          } else {
            // 超了：按体积比反推缩放（面积∝体积）
            const ratio = Math.sqrt(target / size);
            scale = Math.max(0.05, scale * Math.max(0.5, Math.min(1.1, ratio * 0.95)));
          }
          if (w < 8 || h < 8) break;
        }
        if (best) return best;
        // 实在压不下去：给一个明显降尺寸的结果，界面会显示实际体积
        return drawTo(img, mime, 1, 0.05, maxW);
      }
      async function run() {
        if (!picker.count) return toast(T('请先选择图片'), 'warn');
        if (running) return;
        const runToken = ++imgRunSeq;
        cancelFlag = false;
        running = true; startBtn.disabled = true;
        picker.setLocked(true);
        /* 【停止按钮必须真的可用】它初始 disabled（空闲时不该能点），
         * 但原实现只在页尾把它置回 true，从来没在这里解开：
         * 整批压缩（几十张、每张几秒）期间「停止」一直是灰的，
         * 而 cancelFlag 的整套停止/中途退出逻辑都以"用户能按到它"为前提。 */
        stopBtn.disabled = false;
        pageProg = prog;
        prog.show(); S.clear(status);
        const paths = picker.paths.slice();
        const outDir = outDirIn.value.trim() || (window.PathText.dirname(paths[0]) + '/hehe-compressed');
        /* 【最大宽必须是正数】输入框没有 min；用户手打 -100 时旧写法
         * `parseInt(...) || 0` 会把 -100 当有效宽度，w/h2 被算成负数后再夹到
         * 1px，整批图静默输出成 1×1。0 仍然表示「不限」。 */
        const mwRaw = parseInt(maxWIn.value, 10);
        const maxWOpt = Number.isFinite(mwRaw) && mwRaw > 0 ? mwRaw : 0;
        /* 所有参数在开跑时快照：处理期间改模式/格式/质量/目标/最大宽，
         * 只影响下一轮，不会让同一批里前后文件用不同口径（同一个 target
         * 二分编码中途改最大宽还会让几轮试探的尺寸基准不一致）。 */
        const copts = {
          mode: modeSel.value,
          fmt: fmtSel.value,
          quality: Math.min(100, Math.max(10, parseInt(qualityIn.value) || defQuality)) / 100,
          targetKB: parseInt(targetIn.value) || 200,
          maxW: maxWOpt,
        };
        try { await invoke(Channels.CHANNELS.FS.MKDIR, outDir); } catch (e) {
          /* 建目录失败是整批的根因，不能吞掉后让每张图各自报错（R24-32）。 */
          if (runToken === imgRunSeq) {
            S.set(status, 'error', T('✗ 输出目录不可写：') + window.api.errText(e));
            toast(T('输出目录不可写：') + window.api.errText(e), 'error');
            prog.hide(); running = false; startBtn.disabled = false; picker.setLocked(false);
            stopBtn.disabled = true;
            if (pageProg === prog) pageProg = null;
          }
          return;
        }
        let totalBefore = 0, totalAfter = 0, ok = 0, fail = 0, missCount = 0;
        for (let i = 0; i < paths.length; i++) {
          /* 【两个中断条件】
           *   · cancelFlag —— 用户点了停止，或页面已经离开（cleanup 置位）；
           *   · runToken  —— 这一趟已被新一代取代（重开压缩/复用回来后）
           * 任一成立就**不再写新文件**，这是"离开后不得继续落盘"的保证。 */
          if (cancelFlag || runToken !== imgRunSeq) break;
          prog.set((i + 1) / paths.length * 100);
          const p = paths[i];
          const name = p.split(/[\\/]/).pop();
          const row = picker.list.rowAt(i);
          if (row) {
            const t0 = row.querySelector('.tag');
            if (t0) { S.set(t0, 'running', T('压缩中')); t0.className = 'tag tag-orange'; }
          }
          try {
            const img = await loadImg(p);
            const orig = (await invoke(Channels.CHANNELS.FS.STAT, p)).size;
            let mime;
            if (copts.fmt === 'smart') mime = hasAlpha(img) ? 'image/webp' : 'image/jpeg';
            else mime = copts.fmt;
            let du;
            if (copts.mode === 'target') {
              du = await encodeTarget(img, mime, copts.targetKB, copts.maxW);
            } else if (copts.mode === 'smart') {
              const du80 = await drawTo(img, mime, 0.8, 1, copts.maxW);
              if (dataUrlBytes(du80) < orig * 0.92) du = du80;
              else {
                const du60 = await drawTo(img, mime, 0.6, 1, copts.maxW);
                du = dataUrlBytes(du60) < dataUrlBytes(du80) ? du60 : du80;
              }
            } else {
              du = await drawTo(img, mime, copts.quality, 1, copts.maxW);
            }
            /* 【绝不能输出比原图更大的文件】
             * target 模式：源图本来就 ≤ 目标时，encodeTarget 会去找
             * 「≤目标的最大质量」—— 那可能比原图**大**（100KB 源 + 200KB 目标
             * 能得到 150~190KB）。smart 模式：q60 仍大于原图时也照样写盘。
             * 判据统一在 lib/img-pick.js（纯函数，可单测）。
             * 保留原图时直接读原文件字节 —— 不重新编码，做到逐字节等同。 */
            const candBytes = dataUrlBytes(du);
            const targetBytesAbs = copts.mode === 'target' ? copts.targetKB * 1024 : undefined;
            const decision = (window.ImgPick || {}).decideOutcome
              ? window.ImgPick.decideOutcome({
                origBytes: orig,
                mode: copts.mode,
                targetBytes: targetBytesAbs,
                candidate: { bytes: candBytes },
              })
              : { useOriginal: candBytes >= orig, alreadyFits: false, reason: '' };
            let outB64, outExt, alreadyFits = decision.alreadyFits;
            /* 【用户明确选了输出格式时，不能静默复制原格式】
             * 场景：target 模式 + 原图已达标（假设是个 80KB 的 PNG），
             * 而用户把「输出格式」选成了 WebP。原来直接复制 PNG 原文件，
             * 输出目录里躺着一个 .png —— 用户会以为自己选错了。
             * 规则：
             *   · 格式选「智能」 → 允许保留原格式（智能本来就是"看情况"）；
             *   · 格式显式指定（JPG/WebP/PNG）且与原图不同 → 必须转码，
             *     即便结果比原图大（用户要的是那个格式）；此时不再套用
             *     "绝不输出更大文件"的判据，但界面要如实标出体积变化。
             *   · 同格式或智能 → 保留原图的判据照旧生效。 */
            const dot = name.lastIndexOf('.');
            /* 没有扩展名的源（截图另存、程序导出临时文件）不能让
             * `p.split('.').pop()` 把整个路径当成扩展名；否则保留原图时
             * 会拼出 `photo.C:\dir\photo` 这种非法输出名。 */
            const origExt = dot > 0 ? '.' + name.slice(dot + 1).toLowerCase() : '';
            const wantExt = mime === 'image/jpeg' ? '.jpg' : mime === 'image/webp' ? '.webp' : '.png';
            const fmtExpl = copts.fmt !== 'smart';
            const fmtDiff = wantExt !== origExt && !(origExt === '.jpeg' && wantExt === '.jpg');
            const mustConvert = fmtExpl && fmtDiff;
            const useOrig = decision.useOriginal && !mustConvert;
            if (useOrig) {
              const raw = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p);
              outB64 = raw.b64;
              outExt = origExt;
            } else {
              outB64 = du.split(',')[1];
              outExt = wantExt;
              /* 强制转格式时不再是「已达标（保留原格式）」 */
              if (mustConvert) alreadyFits = false;
            }
            // 同名不同扩展（a.png + a.jpg → 都是 a.jpg）时自动加序号，避免互相覆盖
            /* 【离开/停止发生在编码期间：这一张不再落盘】循环开头只挡住"下一张"，
             * 编码本身可能耗时数秒；cleanup 的承诺是"离开后不写新文件"，
             * 所以写盘前再判一次。用户点「停止」时同样不再多写一张。 */
            if (cancelFlag || runToken !== imgRunSeq) break;
            /* 没有扩展名/隐藏文件（.png）时 `replace` 可能得到空串，
             * 兜底保留原文件名的主体，别让输出变成 .jpg 或丢失名字。 */
            const outStem = name.replace(/\.[^.]+$/, '') || name.replace(/^\./, '');
            let outPath = outDir.replace(/[\\/]$/, '') + '/' + outStem + outExt;
            outPath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, outPath);
            /* UNIQUE_PATH 也是异步：期间切页/停止就不能再写这一张。 */
            if (cancelFlag || runToken !== imgRunSeq) break;
            await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, outB64);
            const newSize = (await invoke(Channels.CHANNELS.FS.STAT, outPath)).size;
            /* 【兜底再验一次】上面判的是 dataUrl 的字节数，而写盘的是 base64 解码后的
             * 结果；两者理论上一致，但让写盘后实测的 newSize 再兜一次底更稳
             * （文件系统层面的大小才是最终事实）。万一仍然变大，删掉候选、如实报错。
             * 【强制转格式时例外】用户明确要 JPG/WebP，转出来变大也是他的选择 ——
             * 此时不删文件，但在界面上标出"体积变大"（橙色），不能报绿色成功。 */
            if (newSize > orig && !mustConvert) {
              /* 这个输出是本工具自己刚写的，走 OWN_DELETE（不进门禁）。
               * 原来走 FS.DELETE：默认配置（高危开关关闭）下删除必然失败，
               * 用户目录里就留下一个比原图还大的"压缩结果"，而界面报的是失败。 */
              try { await invoke(Channels.CHANNELS.FS.OWN_DELETE, outPath); } catch (e) {}
              throw new Error(T('压缩结果（{v0}）比原图（{v1}）更大，已放弃', { v0: fmtBytes(newSize), v1: fmtBytes(orig) }));
            }
            /* 【target 模式未达目标：不能显示绿色成功】
             * encodeTarget 从 q95 往下找不到 ≤ 目标的档位时会返回"能压到的最小结果"，
             * 那个结果仍可能高于目标。界面原来只看有没有变小（pct >= 0 就绿），
             * 用户以为达标了，实际拿去上传仍然超限。 */
            const targetMissed = copts.mode === 'target'
              && targetBytesAbs > 0 && newSize > targetBytesAbs;
            if (targetMissed) missCount++;
            ok++; totalBefore += orig; totalAfter += newSize;
            const pct = Math.round((1 - newSize / orig) * 100);
            const sizeEl = row && row.querySelector('.comp-size'), tagEl = row && row.querySelector('.tag');
            if (sizeEl) sizeEl.textContent = `${fmtBytes(orig)} → ${fmtBytes(newSize)}`;
            if (tagEl) {
              /* 【标签必须与真实结果一致】按优先级：
               *   1. 未达目标 → 橙色 + 实际体积（用户要知道没达成）
               *   2. 原图本来就达标 → 「已达标」（蓝色）
               *   3. 用户指定的格式导致变大 → 橙色 + 增幅
               *   4. **保留原图但并非"已达标"** → 「已保留原图」（灰/蓝）
               *   5. 正常压缩 → 绿色 -N%
               * 【第 4 条是本轮补的】smart/target 模式下候选不比原图小时会保留
               * 原图（decision.useOriginal），此时 newSize === orig，pct = 0。
               * 原来落到最后的 else 分支显示绿色 `-0%` —— 用户看到绿色以为
               * 压成功了一点点，实际是"原样输出、没有任何压缩"。 */
              const keptOriginalNotFits = useOrig && !alreadyFits && !targetMissed && !mustConvert;
              if (targetMissed) {
                /* 橙色 + 实际体积：用户必须知道没达成，以及实际是多少 */
                tagEl.textContent = T('未达目标 ') + fmtBytes(newSize);
                tagEl.className = 'tag tag-orange';
                const errEl = row && row.querySelector('.comp-err');
                if (errEl) errEl.textContent = T('目标 {v0}，实际 {v1}（已降到最小可行质量仍超标）', { v0: fmtBytes(targetBytesAbs), v1: fmtBytes(newSize) });
              } else if (alreadyFits) { tagEl.textContent = T('已达标'); tagEl.className = 'tag tag-blue'; }
              else if (mustConvert && newSize > orig) {
                /* 用户要的格式导致变大：如实标橙色，不能说成功 */
                tagEl.textContent = T('转换后变大 +') + (-pct) + '%';
                tagEl.className = 'tag tag-orange';
              } else if (keptOriginalNotFits) {
                /* 候选压不更小 → 保留原图。用灰色"已保留原图"而不是绿色 -0%：
                 * 这不是"压缩成功"，而是"压不动所以没动"。 */
                tagEl.textContent = T('已保留原图');
                tagEl.className = 'tag tag-gray';
                const errEl = row && row.querySelector('.comp-err');
                if (errEl) errEl.textContent = (decision.reason || T('编码结果不比原图小')) + T('，已输出原文件');
              } else { tagEl.textContent = pct >= 0 ? `-${pct}%` : `+${-pct}%`; tagEl.className = 'tag ' + (pct >= 0 ? 'tag-green' : 'tag-orange'); }
              /* 【终态必须写回状态机】进入这一行时标签是 running（L335）。
               * 原实现只改 textContent/className，状态仍停在 running ——
               * 用户中途点「停止」时，上面"停止后把 running 标签复位成未处理"
               * 会把已经压完的每一行也一并改成「未处理」。 */
              S.set(tagEl, 'done');
            }
          } catch (e) {
            fail++;
            if (row) {
              const tagEl2 = row.querySelector('.tag');
              if (tagEl2) { tagEl2.textContent = '✗'; tagEl2.className = 'tag tag-red'; S.set(tagEl2, 'error'); }
              const errEl = row.querySelector('.comp-err');
              if (errEl) errEl.textContent = window.api.errText(e);
            }
          }
        }
        /* 【只有当前这趟才改界面】过期（用户离开/重开）时界面属于别人，
         * 这里保持原样；pageProg 也要清掉，避免 cleanup 操作已过期的元素。 */
        if (runToken !== imgRunSeq) { if (pageProg === prog) pageProg = null; return; }
        /* 【用户点了停止就不能说"完成"】原来停止后循环 break，落到这里照样写
         * 「完成：成功 N…」并弹「压缩完成」—— 用户明明按了停止，却被告知完成，
         * 还会以为剩下那些是被跳过成功的。停了就说停了，并点名还剩几个没处理。 */
        const stopped = cancelFlag;
        cancelFlag = false;
        if (stopped) {
          for (let i = 0; i < paths.length; i++) {
            const row = picker.list.rowAt(i);
            const tagEl = row && row.querySelector('.tag');
            if (tagEl && S.get(tagEl) === 'running') { S.set(tagEl, 'idle', T('未处理')); tagEl.className = 'tag tag-gray'; }
          }
        }
        prog.hide(); running = false; startBtn.disabled = false; picker.setLocked(false);
        stopBtn.disabled = true;
        if (pageProg === prog) pageProg = null;
        if (stopped) {
          const leftN = paths.length - ok - fail;
          S.set(status, 'cancelled', T('已停止：已压缩 {v0} 个，失败 {v1} 个，剩余 {v2} 个未处理；已输出的文件保留在 {v3}', { v0: ok, v1: fail, v2: Math.max(0, leftN), v3: outDir }));
          toast(T('已停止（已压缩 {v0} 个，剩余 {v1} 个未处理）', { v0: ok, v1: Math.max(0, leftN) }), 'warn');
          return;
        }
        /* 【汇总行不能笼统说"完成"】若有文件未达目标，用户只看到绿色总数
         * 会以为全部达标。这里把未达标数单独列出来。 */
        const missedNote = missCount ? T('，其中 {v0} 个未达目标', { v0: missCount }) : '';
        if (totalBefore) {
          S.set(status, 'done', T('完成：成功 {v0}，失败 {v1}{v2}，合计 {v3} → {v4}（节省 {v5}），输出目录 {v6}', { v0: ok, v1: fail, v2: missedNote, v3: fmtBytes(totalBefore), v4: fmtBytes(totalAfter), v5: fmtBytes(Math.max(0, totalBefore - totalAfter)), v6: outDir }));
        } else {
          S.clear(status);
        }
        toast(T('压缩完成（{v0} 成功 / {v1} 失败{v2}）', { v0: ok, v1: fail, v2: missedNote }), fail || missCount ? 'warn' : 'success');
      }
      page.appendChild(div('card', div('card-title', T('选择图片')), picker.el));
      page.appendChild(div('card', div('card-title', T('压缩参数')),
        div('form-row', h('span', { class: 'form-label' }, T('模式')), modeSel,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('质量')), qualityIn,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('目标体积')), targetIn, h('span', { class: 'field-hint' }, 'KB'),
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, T('最大宽')), maxWIn),
        div('form-row', h('span', { class: 'form-label' }, T('输出格式')), fmtSel),
        /* PNG + 指定质量时把「为什么滑杆灰了」写在格式行下面 */
        div('form-row', pngQualityHint),
        div('form-row', h('span', { class: 'form-label' }, T('输出')), outDirIn, pickOutBtn),
        div('form-row', startBtn, ' ', stopBtn, prog.el, status)));
      registerHotkeys();
      // 测试钩子：**只在开发态挂载**（打包版默认不挂，避免留下可注入的调试后门）。
      // 打包态跑 E2E 时用环境变量 HEHE_TEST_HOOKS=1 临时开启。
      if (window.api.isDev) (/** @type {any} */ (window.__heheTest = window.__heheTest || {})).imgCompress = {
        setPaths: (arr) => { picker.clear(); picker.add(arr); },
        setOpts: (o) => {
          if (o.mode) { modeSel.value = o.mode; modeSel.dispatchEvent(new Event('change')); }
          if (o.quality != null) qualityIn.value = o.quality;
          if (o.target != null) targetIn.value = o.target;
          if (o.maxW != null) maxWIn.value = o.maxW;
          if (o.fmt) fmtSel.value = o.fmt;
        },
        run: () => run()
      };
    }
  })
})();
