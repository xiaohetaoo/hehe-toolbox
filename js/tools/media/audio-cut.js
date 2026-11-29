/* 模块：多媒体处理 —— audio-cut（任务 9 从 media.js 拆出，逻辑逐字搬移，未改语义） */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { register } = window.Registry;
  const { div, btn, toast, filePicker, fmtBytes } = window.ui;
  const { invoke } = window.api;
  const MOD = 'media';

register({
    id: 'audio-cut', name: '音频剪辑', nameEn: 'Audio Trim', module: MOD, icon: 'scissors',
    desc: '截取音频片段、淡入淡出、音量增益（ffmpeg）', descEn: 'Cut audio segments, fade in / out, and adjust gain (ffmpeg)',
    keywords: ['音频', '剪辑', '截取', '淡入', '淡出', '音量'],
    render(page) {
      let running = false; // 防重入标志：处理中禁止重复点击
      /* 【per-run 序号】FFMPEG.AUDIO_CUT 是阻塞式 IPC（主进程跑完才返回），
       * 没有 job id 可 kill。切页后 ffmpeg 会跑完，但结果不该再写回
       * 已离开的页面 —— 否则 toast 会出现在**新页面**上（"剪辑完成"
       * 与用户当前在做的事无关）。与 lan-scan 同一口径。 */
      let cutRunSeq = 0;
      /* 【页面生命周期】走统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
      const lc = window.registerPageLifecycle
        ? window.registerPageLifecycle('audio-cut', {
          onLeave() {
            cutRunSeq++;
            /* 【离开页面必须复位 running】它在第一个 await（FFMPEG.STATUS）
             * 与 ffmpeg 执行期间一直是 true；cleanup 只递增序号时，
             * 保活复用回来点「开始剪辑」会被开头的 running 静默挡掉 ——
             * 用户看到的是"按钮点了没反应"。 */
            try {
              running = false;
              goBtn.disabled = false;
              if (/处理中/.test(status.textContent || '')) status.textContent = '已离开页面，本次剪辑结果不再写回';
            } catch (e) {}
          },
        })
        : null;
      if (!lc && window.App && App.onCleanup) {
        App.onCleanup(() => {
          cutRunSeq++;
          try {
            running = false;
            goBtn.disabled = false;
            if (/处理中/.test(status.textContent || '')) status.textContent = '已离开页面，本次剪辑结果不再写回';
          } catch (e) {}
        });
      }
      /* 复用回来：清掉“已离开页面”的临时状态，真正完成/失败结果不动。 */
      if (window.App && App.onEnter) App.onEnter(() => {
        try { if (/^已离开页面/.test(status.textContent || '')) status.textContent = ''; } catch (e) {}
      });
      const picker = filePicker({
        text: '拖入或选择音频文件（可多选则取第一个）',
        single: true,
        emptyText: '还没有选择音频',
        filters: [{ name: '音频', extensions: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg'] }]
      });
      const ssIn = h('input', { class: 'input input-sm mono', placeholder: '00:00', style: { width: '70px' } });
      const toIn = h('input', { type: 'number', class: 'input input-sm', placeholder: '秒数', style: { width: '70px' }, title: '从起点开始截取的时长' });
      const fadeInIn = h('input', { type: 'number', class: 'input input-sm', value: '0', min: '0', max: '30', style: { width: '56px' }, title: '淡入秒数（0=关闭）' });
      const fadeOutIn = h('input', { type: 'number', class: 'input input-sm', value: '0', min: '0', max: '30', style: { width: '56px' }, title: '淡出秒数（0=关闭）' });
      const gainIn = h('input', { type: 'number', class: 'input input-sm', value: '0', step: '0.5', style: { width: '60px' }, title: '音量增益（dB，0=不变，负值降低）' });
      const fmtSel = h('select', { class: 'select input-sm' }, h('option', { value: 'keep' }, '保持原格式'), h('option', { value: 'mp3' }, 'MP3'), h('option', { value: 'm4a' }, 'M4A'), h('option', { value: 'wav' }, 'WAV'));
      const status = h('div', { class: 'field-hint' }, '');
      const goBtn = btn('开始剪辑', 'btn-primary', run, 'scissors');
      async function run() {
        if (running) return; // 防重入
        const runToken = ++cutRunSeq;
        running = true;
        if (!picker.count) { running = false; return toast('请先选择音频', 'warn'); }
        const st = await invoke(Channels.CHANNELS.FFMPEG.STATUS).catch(() => ({ ffmpeg: null }));
        /* 预检期间用户可能已经切页：这里必须先判过期，不能再往下启动 ffmpeg。 */
        if (runToken !== cutRunSeq) { running = false; return; }
        if (!st.ffmpeg) { running = false; toast('未安装 FFmpeg', 'warn'); window.App.openTool('ffmpeg-setup'); return; }
        const src = picker.paths[0];
        const dur = Math.max(0, +toIn.value || 0);
        const fi = Math.max(0, +fadeInIn.value || 0), fo = Math.max(0, +fadeOutIn.value || 0), gain = +gainIn.value || 0;
        let fmt = fmtSel.value;
        if (fmt === 'keep') { const e = src.split('.').pop().toLowerCase(); fmt = ['mp3', 'm4a', 'wav', 'flac'].includes(e) ? e : 'mp3'; }
        // 固定 _cut 名会让「反复调参数试听剪辑」每次都覆盖上一次的成果
        // （ffmpeg 带 -y 直接改写）。用 fs:unique-path 生成不重名的目标。
        goBtn.disabled = true; status.textContent = '处理中…';
        try {
          const out = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, src.replace(/\.\w+$/, '_cut.' + fmt));
          /* UNIQUE_PATH 也是一次 IPC；期间切页就不能再真正开剪。 */
          if (runToken !== cutRunSeq) return;
          const r = await invoke(Channels.CHANNELS.FFMPEG.AUDIO_CUT, {
            input: src, out, ss: ssIn.value.trim(), dur, fadeIn: fi, fadeOut: fo, gain, format: fmt
          });
          /* 页面已离开：结果不写回（文件已生成，但用户此刻在看别的页面） */
          if (runToken !== cutRunSeq) return;
          status.textContent = `✓ 已输出：${out}（${fmtBytes(r.size)}）`;
          toast('剪辑完成', 'success');
        } catch (e) {
          if (runToken !== cutRunSeq) return;   // 过期的失败不弹错
          status.textContent = '✗ ' + e.message;
          toast(e.message, 'error');
        } finally { goBtn.disabled = false; running = false; }
      }
      page.appendChild(div('card', div('card-title', '音频'), picker.el));
      page.appendChild(div('card', div('card-title', '剪辑参数'),
        div('form-row', h('span', { class: 'form-label' }, '起点'), ssIn,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, '时长（秒）'), toIn,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, '淡入'), fadeInIn,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, '淡出'), fadeOutIn,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, '增益dB'), gainIn,
          h('span', { class: 'form-label', style: { minWidth: 'auto' } }, '格式'), fmtSel),
        div('form-row', goBtn, status)));
    }
  })
})();
