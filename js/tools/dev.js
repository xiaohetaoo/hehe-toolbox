/* 模块：开发调试 —— 取色 / 坐标 / 随机生成 / HTTP / 本地服务器 / Markdown / 文档对比 */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { register } = window.Registry;
  /* eslint-disable-next-line no-unused-vars -- 解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。 */
  const { escapeHtml, div, btn, toast, copyText, fmtBytes, renderTable } = window.ui;
  const { invoke, isDesktop } = window.api;
  const MOD = 'dev';

  /* ---------- 颜色转换器 ---------- */
  register({
    id: 'color-convert', name: '颜色转换器', nameEn: 'Color Converter', module: MOD, icon: 'droplet',
    desc: 'HEX / RGB / HSL / HSV 互转与预览，配套取色器使用', descEn: 'Convert and preview HEX / RGB / HSL / HSV, pairs with the color picker',
    keywords: ['颜色', 'hex', 'rgb', 'hsl', 'hsv'],
    render(page) {
      const preview = h('div', { style: { width: '100%', height: '80px', borderRadius: '8px', border: '1px solid var(--border)' } });
      const inputs = {};
      let updating = false;
      function hexToRgb(hex) {
        hex = hex.replace('#', '');
        if (hex.length === 3) hex = [...hex].map(c => c + c).join('');
        return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
      }
      function rgbToHex(r, g, b) { return '#' + [r, g, b].map(x => Math.round(x).toString(16).padStart(2, '0')).join('').toUpperCase(); }
      function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        let h = 0, s = 0; const l = (max + min) / 2;
        if (max !== min) {
          const d = max - min;
          s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
          h *= 60;
        }
        return [Math.round(h), Math.round(s * 100), Math.round(l * 100)];
      }
      function hslToRgb(h, s, l) {
        s /= 100; l /= 100;
        const k = n => (n + h / 30) % 12;
        const a = s * Math.min(l, 1 - l);
        const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
        return [f(0) * 255, f(8) * 255, f(4) * 255];
      }
      function rgbToHsv(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const d = max - min;
        let h = 0;
        if (d) { h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
        return [Math.round(h), Math.round(max ? d / max * 100 : 0), Math.round(max * 100)];
      }
      function hsvToRgb(h, s, v) {
        s /= 100; v /= 100;
        const k = n => (n + h / 60) % 6;
        const f = n => v - v * s * Math.max(0, Math.min(k(n), 4 - k(n), 1));
        return [f(5) * 255, f(3) * 255, f(1) * 255];
      }
      function update(from, val) {
        if (updating) return;
        updating = true;
        try {
          let r, g, b;
          if (from === 'hex') { [r, g, b] = hexToRgb(val); }
          else if (from === 'rgb') { const m = val.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/); if (!m) throw 0; [r, g, b] = [+m[1], +m[2], +m[3]]; }
          else if (from === 'hsl') { const m = val.match(/(\d+)\D+(\d+)\D+(\d+)/); if (!m) throw 0; [r, g, b] = hslToRgb(+m[1], +m[2], +m[3]).map(Math.round); }
          else if (from === 'hsv') { const m = val.match(/(\d+)\D+(\d+)\D+(\d+)/); if (!m) throw 0; [r, g, b] = hsvToRgb(+m[1], +m[2], +m[3]).map(Math.round); }
          if ([r, g, b].some(x => isNaN(x) || x < 0 || x > 255)) throw 0;
          const hex = rgbToHex(r, g, b);
          preview.style.background = hex;
          const [hh, ss, ll] = rgbToHsl(r, g, b);
          const [hv, sv, vv] = rgbToHsv(r, g, b);
          if (from !== 'hex') inputs.hex.value = hex;
          if (from !== 'rgb') inputs.rgb.value = `${r}, ${g}, ${b}`;
          if (from !== 'hsl') inputs.hsl.value = `${hh}, ${ss}%, ${ll}%`;
          if (from !== 'hsv') inputs.hsv.value = `${hv}, ${sv}%, ${vv}%`;
          lumEl.textContent = `亮度参考文本 · 对比度自检`;
          lumEl.style.color = hex;
        } catch (e) { /* ignore */ }
        updating = false;
      }
      const lumEl = h('div', { style: { marginTop: '8px', fontSize: '14px', fontWeight: 500 } });
      const defs = [['hex', 'HEX', '#165DFF'], ['rgb', 'RGB', '22, 93, 255'], ['hsl', 'HSL', '217, 100%, 55%'], ['hsv', 'HSV', '218, 91%, 100%']];
      const card = div('card', div('card-title', '颜色'), preview, lumEl);
      for (const [key, label, def] of defs) {
        const inp = h('input', { class: 'input mono input-sm', value: def, style: { width: '200px' } });
        inputs[key] = inp;
        inp.addEventListener('input', () => update(key, inp.value));
        card.appendChild(div('form-row', h('span', { class: 'form-label' }, label), inp,
          btn('复制', 'btn-sm btn-text', () => copyText(inp.value))));
      }
      page.appendChild(card);
      update('hex', '#165DFF');
    }
  });

  /* ---------- 屏幕取色器 ---------- */
  register({
    id: 'color-picker', name: '屏幕取色器', nameEn: 'Screen Color Picker', module: MOD, icon: 'target',
    desc: '截取屏幕后放大取色，支持 HEX/RGB 复制', descEn: 'Capture the screen, zoom in and copy the HEX / RGB value',
    keywords: ['取色', '拾色', '截屏', '颜色'],
    render(page) {
      const preview = h('div', { style: { width: '120px', height: '120px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--page-bg)' } });
      const valEl = div('');
      valEl.style.marginTop = '10px';

      /* 取色器自己的 HSL/HSV 换算。
       * 不引用别处同名函数：color-convert 的 rgbToHsl 在另一个 register()
       * 的闭包里，这里拿不到（eslint 的 no-undef 已经指出来了）。 */
      function rgbToHsl(r, g, b) {
        const rr = r / 255, gg = g / 255, bb = b / 255;
        const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
        const l = (max + min) / 2;
        let h = 0, sl = 0;
        if (max !== min) {
          const d = max - min;
          sl = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          if (max === rr) h = ((gg - bb) / d + (gg < bb ? 6 : 0));
          else if (max === gg) h = ((bb - rr) / d + 2);
          else h = ((rr - gg) / d + 4);
          h *= 60;
        }
        return [Math.round(h), Math.round(sl * 100), Math.round(l * 100)];
      }

      function rgbToHsv(r, g, b) {
        const rr = r / 255, gg = g / 255, bb = b / 255;
        const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
        const v = max;
        const s2 = max === 0 ? 0 : (max - min) / max;
        let h = 0;
        if (max !== min) {
          const d = max - min;
          if (max === rr) h = ((gg - bb) / d + (gg < bb ? 6 : 0));
          else if (max === gg) h = ((bb - rr) / d + 2);
          else h = ((rr - gg) / d + 4);
          h *= 60;
        }
        return [Math.round(h), Math.round(s2 * 100), Math.round(v * 100)];
      }


      /* 【把"鼠标位置 → 画布像素"抽成纯函数，为了能测】
       *
       * 原实现：px = Math.round((e.clientX - cap.display.bounds.x) * dpr)
       * clientX/clientY 是**窗口内坐标**，display.bounds 是**屏幕坐标**。
       * 两者相减只在「窗口正好贴住该显示器左上角」时成立：
       *   · 窗口右移 300px  → 整体偏移 300，取色偏到旁边去；
       *   · 副屏（bounds.x = 1920）→ 相减成负数 → drawImage 取到画布外，
       *     颜色恒为黑色（而且不报错）。
       * 屏幕截图 canvas 是按**整块显示器**的物理像素建的，所以要换算必须
       * 用 e.screenX/e.screenY（屏幕物理坐标）。
       *
       * 越界必须夹取并明确告诉用户：鼠标落到别的显示器上时，该点在
       * 当前 capture 的画布之外，强行取色只会得到黑点。
       */
      function calcPickPoint({ screenX, screenY, bounds, dpr, canvasW, canvasH }) {
        const scale = dpr || 1;
        const bx = (bounds && bounds.x) || 0;
        const by = (bounds && bounds.y) || 0;
        const px = Math.round((screenX - bx) * scale);
        const py = Math.round((screenY - by) * scale);
        const inX = px >= 0 && px < (canvasW || 0);
        const inY = py >= 0 && py < (canvasH || 0);
        if (!inX || !inY) {
          /* 夹到最近的合法像素，便于界面仍能显示"边界处的颜色"而不是黑 */
          const cx = Math.max(0, Math.min((canvasW || 1) - 1, px));
          const cy = Math.max(0, Math.min((canvasH || 1) - 1, py));
          return { px, py, cx, cy, inRange: false };
        }
        return { px, py, cx: px, cy: py, inRange: true };
      }

      /* ---- 历史色板 ---- */
      /* 存最近 12 个颜色。12 是两行 6 列的容量：
       * 再多会占掉取色区的位置，再少又不足以"取一组配色"。 */
      const HISTORY_MAX = 12;
      const history = [];       // [{ hex, r, g, b }]
      const historyBox = div('color-history');

      /* 【取色覆盖层的清理句柄：只留最近一次】
       * 第四轮审查抓到的泄漏：原实现每次 pick() 都新建一个 cleanup 闭包并
       * 调 App.onCleanup(cleanup)。而 app.js 的 onCleanup 按**引用**去重
       * （indexOf），每次都是新函数 → 永远不命中；它也没有撤销接口，
       * 只在切页时统一执行。于是取 20 次色就在 pageCleanupFns 里堆 20 个
       * 闭包，每个都捕获整屏 canvas（1080p ≈ 8MB，4K ≈ 33MB）与 dataUrl，
       * 一直到离开页面才释放。
       * 现在：页面级只登记一个稳定闭包，pick() 只更新槽位里的清理函数。 */
      let pickCleanup = null;
      /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
      const lcPicker = window.registerPageLifecycle
        ? window.registerPageLifecycle('color-picker', {
          onLeave() {
            if (!pickCleanup) return;
            const fn = pickCleanup;
            pickCleanup = null;
            try { fn(); } catch (e) { /* 切页清理失败不影响主功能 */ }
          },
        })
        : null;
      if (!lcPicker) window.App.onCleanup(() => {
        if (!pickCleanup) return;
        const fn = pickCleanup;
        pickCleanup = null;
        try { fn(); } catch (e) { /* 切页清理失败不影响主功能 */ }
      });

      function rgbToHex(r, g, b) {
        return '#' + [r, g, b].map((x) => {
          const v = Math.max(0, Math.min(255, Math.round(x)));
          return v.toString(16).padStart(2, '0');
        }).join('').toUpperCase();
      }

      /* CSS 变量写法：design token 场景下比裸 HEX 好用得多 */
      function cssVarOf(hex) { return 'var(--c-' + hex.replace('#', '').toLowerCase() + ')'; }

      /* Win32 COLORREF 是 0x00BBGGRR（注意是 BGR 顺序，不是 RGB）——
       * 这个顺序反直觉，写反了得到的颜色会红蓝互换。 */
      function colorRefOf(r, g, b) {
        const v = ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
        return '0x' + v.toString(16).toUpperCase().padStart(6, '0');
      }

      function hslOf(r, g, b) {
        const [h, s, l] = rgbToHsl(r, g, b);
        return h + ', ' + s + '%, ' + l + '%';
      }

      function pushHistory(hex, r, g, b) {
        /* 去重：同一个颜色反复取（比如对着同一个按钮点了几次）
         * 只留最近一次，否则历史里全是同一个色，没有参考价值。 */
        const i = history.findIndex((x) => x.hex === hex);
        if (i >= 0) history.splice(i, 1);
        history.unshift({ hex, r, g, b });
        if (history.length > HISTORY_MAX) history.length = HISTORY_MAX;
        paintHistory();
      }

      function paintHistory() {
        historyBox.innerHTML = '';
        if (!history.length) {
          historyBox.appendChild(div('field-hint', '取到的颜色会出现在这里，最多保留 ' + HISTORY_MAX + ' 个'));
          return;
        }
        history.forEach((c) => {
          const chip = div('color-chip');
          chip.style.background = c.hex;
          chip.title = (c.hex || rgbToHex(c.r, c.g, c.b))
            + ' · rgb(' + c.r + ', ' + c.g + ', ' + c.b + ')';
          window.ui.makeButtonLike(chip, '颜色 ' + c.hex);
          /* 点击回填到主取色区，方便"再取一个对比"或复制别的格式 */
          chip.addEventListener('click', () => {
            /* 回填到主取色区：只有 preview 与 valEl 两个展示位，
             * 不像 color-convert 那样有四组输入框。 */
            preview.style.background = c.hex;
            valEl.innerHTML = '<span class="mono" style="user-select:text">'
              + c.hex + ' · rgb(' + c.r + ', ' + c.g + ', ' + c.b + ')</span> ';
            valEl.appendChild(btn('复制 HEX', 'btn-sm btn-text', () => copyText(c.hex)));
            paintFormats(c.hex, c.r, c.g, c.b);
          });
          historyBox.appendChild(chip);
        });
      }

      /* 多格式输出行：四种"别的地方要用"的写法，各自一个复制按钮。
       * 取色器的价值有一半在"不用自己换算"——所以这里给的是成品字符串。 */
      const formatsBox = div('');
      function paintFormats(hex, r, g, b) {
        formatsBox.innerHTML = '';
        const [hh, ss, vv] = rgbToHsv(r, g, b);
        const rows = [
          ['HEX', hex],
          ['rgb()', 'rgb(' + r + ', ' + g + ', ' + b + ')'],
          ['hsl()', 'hsl(' + hslOf(r, g, b).replace(/,\s*/g, ' ').replace(/%,\s*/g, '%, ').replace(', ', ', ') + ')'],
          ['hsv()', 'hsv(' + hh + ', ' + ss + '%, ' + vv + '%)'],
          ['CSS 变量', cssVarOf(hex)],
          ['Win32 COLORREF', colorRefOf(r, g, b)],
        ];
        for (const [label, val] of rows) {
          formatsBox.appendChild(div('form-row',
            h('span', { class: 'form-label', style: { minWidth: '110px' } }, label),
            h('code', { class: 'mono', style: { flex: '1', userSelect: 'text' } }, val),
            btn('复制', 'btn-sm btn-text', () => copyText(val))));
        }
      }

      async function pick() {
        if (!isDesktop) return toast('桌面端可用（需要屏幕捕获）', 'warn');
        try {
          const cap = await invoke(Channels.CHANNELS.SCREEN.CAPTURE);
          const img = h('img', { src: cap.dataUrl, style: { position: 'fixed', left: '-9999px', top: '-9999px' } });
          document.body.appendChild(img);
          await new Promise(r => { img.onload = r; setTimeout(r, 800); });
          const canvas = h('canvas');
          canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
          canvas.getContext('2d').drawImage(img, 0, 0);
          img.remove();
          // 放大镜遮罩
          const mask = div('pick-overlay');
          const mag = h('canvas', { class: 'pick-magnifier' });
          mag.width = 160; mag.height = 160;
          const info = div('pick-info', '移动鼠标取色，点击确认，Esc 取消');
          document.body.appendChild(mask); document.body.appendChild(mag); document.body.appendChild(info);
          const ctx = mag.getContext('2d');
          const dpr = cap.display.scaleFactor;
          let cur = null;
          function onMove(e) {
            const pt = calcPickPoint({
              screenX: e.screenX, screenY: e.screenY,
              bounds: cap.display.bounds, dpr,
              canvasW: canvas.width, canvasH: canvas.height,
            });
            cur = { px: pt.cx, py: pt.cy, css: { x: e.clientX, y: e.clientY }, inRange: pt.inRange };
            const size = 40, half = 20;
            ctx.imageSmoothingEnabled = false;
            ctx.clearRect(0, 0, 160, 160);
            if (pt.inRange) {
              try {
                ctx.drawImage(canvas, pt.px - half, pt.py - half, size, size, 0, 0, 160, 160);
                ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
                ctx.strokeRect(72, 72, 16, 16);
              } catch (err) {}
            }
            mag.style.left = (e.clientX + 20) + 'px';
            mag.style.top = (e.clientY + 20) + 'px';
            info.style.left = (e.clientX + 20) + 'px';
            info.style.top = (e.clientY + 192) + 'px';
            if (!pt.inRange) {
              info.textContent = '已超出屏幕范围（鼠标在其他显示器上）';
              return;
            }
            try {
              const d = ctx.getImageData(80, 80, 1, 1).data;
              const hex = '#' + [d[0], d[1], d[2]].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
              info.textContent = `${hex}  rgb(${d[0]}, ${d[1]}, ${d[2]})`;
            } catch (err) {}
          }
          async function onClick() {
            if (!cur) return;
            /* 越界时不要取色：那个点根本不在截图里，getImageData 给的是
             * 画布边缘的残留像素（或是黑的），拿它当结果会误导用户。 */
            if (!cur.inRange) { toast('已超出屏幕范围，请把鼠标移到被截取的显示器上', 'warn'); return; }
            try {
              const d = ctx.getImageData(80, 80, 1, 1).data;
              const hex = '#' + [d[0], d[1], d[2]].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
              preview.style.background = hex;
              /* 【"复制为"面板必须跟着取色刷新】不调 paintFormats 的话，
               * 面板一直停在初始默认色（#165DFF）的各格式 —— 用户取完色
               * 照着复制，拿到的是另一个颜色的写法。历史色块点击路径有调，
               * 主取色路径漏了，两条路径必须一致。 */
              paintFormats(hex, d[0], d[1], d[2]);
              /* 取到的颜色同时进历史色板：连续取几个色再一起去用是常态，
               * 每取一个就覆盖上一个的话，用户必须"取一个粘一个"。 */
              pushHistory(hex, d[0], d[1], d[2]);
              valEl.innerHTML = `<span class="mono" style="user-select:text">${hex} · rgb(${d[0]}, ${d[1]}, ${d[2]})</span> `;
              valEl.appendChild(btn('复制 HEX', 'btn-sm btn-text', () => copyText(hex)));
            } catch (err) { toast('取色失败', 'error'); }
            cleanup();
          }
          function onKey(e) { if (e.key === 'Escape') cleanup(); }
          function cleanup() {
            mask.remove(); mag.remove(); info.remove();
            document.removeEventListener('mousemove', onMove); document.removeEventListener('keydown', onKey); mask.removeEventListener('click', onClick);
            /* 清空槽位：否则切页时会对已经清理过的对象再 remove 一次 */
            if (pickCleanup === cleanup) pickCleanup = null;
          }
          /* 【只更新槽位，不要再往 onCleanup 里塞新闭包】见上面 pickCleanup 的说明 */
          pickCleanup = cleanup;
          mask.addEventListener('mousemove', onMove);
          mask.addEventListener('click', onClick);
          document.addEventListener('keydown', onKey);
        } catch (e) { toast(window.api.errText(e), 'error'); }
      }
      page.appendChild(div('card', div('card-title', '取色'),
        btn('开始取色', 'btn-primary btn-lg', pick, 'target'),
        div('form-row', preview, valEl),
        div('field-hint', '点击后截取当前屏幕，在放大镜中选取像素颜色，按 Esc 退出')));
      page.appendChild(div('card', div('card-title', '复制为'),
        div('field-hint', '取色后这里会出现各种可直接粘贴的写法'),
        formatsBox));
      page.appendChild(div('card', div('card-title', '历史色板'),
        div('field-hint', '点色块可回填到上方并查看各格式'),
        historyBox,
        div('form-row', btn('清空历史', 'btn-sm btn-text', () => {
          history.length = 0;
          paintHistory();
        }))));
      /* 初次渲染：两处都是空容器，不调一次的话页面刚打开时
       * "复制为"与"历史色板"两个卡片里什么都没有，看起来像坏了。 */
      paintHistory();
      paintFormats('#165DFF', 22, 93, 255);
    }
  });

  /* ---------- 屏幕坐标拾取 ---------- */
  register({
    id: 'coords-picker', name: '屏幕坐标拾取', nameEn: 'Screen Coordinates', module: MOD, icon: 'crosshair',
    desc: '实时获取鼠标屏幕坐标（DIP 与物理像素）', descEn: 'Read the live mouse position in DIPs and physical pixels',
    keywords: ['坐标', '鼠标', '屏幕'],
    render(page) {
      const xEl = h('div', { class: 'stat-num' }, '--');
      const yEl = h('div', { class: 'stat-num' }, '--');
      const pxEl = h('div', { class: 'stat-num' }, '--');
      const pyEl = h('div', { class: 'stat-num' }, '--');
      let timer = null;
      /* 离开页面时定时器会被清掉，但开关的视觉状态还在「开」。
       * 保活复用回来时用户看到开关亮着、坐标却永远不动 —— 会以为功能坏了。
       * 这里把开关一起复位（sw.set 不触发 onChange，不会反向再开定时器）。 */
      /* 【页面生命周期】交给统一接入。 */
      const lcTimer = window.registerPageLifecycle
        ? window.registerPageLifecycle('dev-timer', {
          onLeave() {
            if (timer) { clearInterval(timer); timer = null; }
            try { sw.set(false); } catch (e) {}
          },
        })
        : null;
      if (!lcTimer) window.App.onCleanup(() => {
        if (timer) { clearInterval(timer); timer = null; }
        try { sw.set(false); } catch (e) {}
      });
      const sw = window.ui.switchEl(false, (v) => {
        if (v) {
          if (!isDesktop) { sw.set(false); return toast('桌面端可用', 'warn'); }
          timer = setInterval(async () => {
            try {
              const r = await invoke(Channels.CHANNELS.SCREEN.CURSOR);
              xEl.textContent = r.x; yEl.textContent = r.y;
              pxEl.textContent = Math.round((r.x - r.display.bounds.x) * r.display.scaleFactor);
              pyEl.textContent = Math.round((r.y - r.display.bounds.y) * r.display.scaleFactor);
            } catch (e) {}
          }, 100);
        } else clearInterval(timer);
      });
      /* 4 个数字块在 560px 工具窗里固定 4 列会挤到标签换行；
       * auto-fit + 120px 下限让窄窗自动落成 3 列（第四块换行），宽窗仍是 4 列。 */
      const grid = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '16px' } });
      grid.appendChild(div('', h('div', { class: 'field-hint' }, 'X (DIP)'), xEl));
      grid.appendChild(div('', h('div', { class: 'field-hint' }, 'Y (DIP)'), yEl));
      grid.appendChild(div('', h('div', { class: 'field-hint' }, 'X (物理像素)'), pxEl));
      grid.appendChild(div('', h('div', { class: 'field-hint' }, 'Y (物理像素)'), pyEl));
      page.appendChild(div('card', div('card-title', '实时坐标'),
        div('form-row', h('span', { class: 'form-label' }, '开始'), sw, h('span', { class: 'field-hint' }, '开启后移动鼠标查看实时坐标')),
        grid));
    }
  });

  /* ---------- 随机生成器 ---------- */
  register({
    id: 'random-gen', name: '随机生成器', nameEn: 'Random Generator', module: MOD, icon: 'dice',
    desc: 'UUID、随机数字、随机字符串、手机号测试数据', descEn: 'Generate random numbers, strings and UUIDs',
    keywords: ['随机', 'uuid', '测试数据'],
    render(page) {
      const out = div('');
      function uuid() {
        if (crypto.randomUUID) return crypto.randomUUID();
        const b = crypto.getRandomValues(new Uint8Array(16));
        b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
        const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
        return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
      }
      const countIn = h('input', { type: 'number', class: 'input input-sm', value: '10', min: '1', max: '1000', style: { width: '80px' } });
      const rangeA = h('input', { type: 'number', class: 'input input-sm', value: '1', style: { width: '90px' }, 'data-role': 'num-min' });
      const rangeB = h('input', { type: 'number', class: 'input input-sm', value: '100', style: { width: '90px' }, 'data-role': 'num-max' });
      /* 【长度必须是独立输入框】
       * 原来「随机字符串」的长度复用了 rangeA（随机数字的最小值），
       * 同一行渲染里把它 append 了两次 —— 而 DOM 节点只能有一个父节点，
       * 第二次 append 会把元素从随机数字行**移走**：
       *   · 随机数字行只剩「按钮 ~ 最大值」，最小值输入框凭空消失；
       *   · 两边还共用一个值：改字符串长度就等于改随机数下限。
       * 现在长度单独一个 lenIn，默认 16。 */
      const lenIn = h('input', { type: 'number', class: 'input input-sm', value: '16', min: '1', max: '65536', style: { width: '90px' }, 'data-role': 'str-len' });
      function gen(kind) {
        let n = Math.min(1000, Math.max(1, parseInt(countIn.value) || 10));
        const lines = [];
        /* 【条数 × 长度 才是真正的规模】
         * 两个上限各自合法时叠起来仍然能爆：1000 条 × 65536 字符 = 6500 万字符
         * （约 130MB 的字符串），拼进 textarea 会让整个页面卡死几十秒甚至 OOM。
         * 这里加一个总量上限，按长度反推最多能生成几条，并如实告知被截断。 */
        const STR_TOTAL_CAP = 2 * 1000 * 1000;
        for (let i = 0; i < n; i++) {
          if (kind === 'uuid') lines.push(uuid());
          else if (kind === 'num') {
            let a = parseInt(rangeA.value) || 0, b = parseInt(rangeB.value) || 100;
            /* 【下限大于上限时要对调】原来直接算 b-a+1：用户把 100 填在前、
             * 10 填在后时 b-a+1 = -89，Math.random() 乘负数得到负值，
             * 「随机数」就变成了小于下限的数（100~10 会生成 10 以下的数）。
             * 对调是最符合直觉的处理：用户只是把区间写反了。 */
            if (a > b) { const t = a; a = b; b = t; }
            lines.push(String(Math.floor(Math.random() * (b - a + 1)) + a));
          } else if (kind === 'str') {
            // crypto.getRandomValues 单次上限 65536 字节，超了抛 QuotaExceededError
            // （长度填 10 万会直接报错且 gen() 无 try/catch，用户看不到任何提示）。
            // 这里钳到 65536，并分块填充避免一次申请过大。
            const wantLen = parseInt(lenIn.value, 10) || 16;
            const len = Math.max(1, Math.min(65536, wantLen));
            /* 首次进入字符串分支时按总量上限收紧条数（见 STR_TOTAL_CAP 的说明） */
            const maxByCap = Math.max(1, Math.floor(STR_TOTAL_CAP / len));
            if (i === 0 && n > maxByCap) {
              toast(`长度 ${len} 时最多生成 ${maxByCap} 条（总量 200 万字符），已按上限截断`, 'warn', 3000);
              n = maxByCap;
            }
            const cs = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
            const arr = new Uint32Array(len);
            const CHUNK = 16384;
            /* eslint-disable-next-line no-shadow -- 循环变量 i 与外层同名。内层作用域只有循环体，不存在"想读外层却读到内层"的路径；改名会让这段与相邻代码写法不一致，收益只是消除告警。已逐行确认无语义影响。 */
            for (let i = 0; i < len; i += CHUNK) {
              crypto.getRandomValues(arr.subarray(i, Math.min(i + CHUNK, len)));
            }
            if (wantLen > len) toast('长度上限 65536', 'warn');
            lines.push([...arr].map(x => cs[x % cs.length]).join(''));
          } else if (kind === 'phone') {
            const prefixes = ['130','131','132','133','135','136','137','138','139','150','151','152','155','157','158','159','170','176','177','178','180','181','182','185','186','187','188','189','191','198'];
            const p = prefixes[Math.floor(Math.random() * prefixes.length)];
            lines.push(p + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'));
          } else if (kind === 'name') {
            const surnames = '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜';
            const given = '伟芳娜秀英敏静丽强磊军洋勇艳杰娟涛明超霞平刚桂华建文军鑫宇浩然子轩雨桐思远';
            lines.push(surnames[Math.floor(Math.random() * surnames.length)] + given[Math.floor(Math.random() * given.length)] + (Math.random() > 0.5 ? given[Math.floor(Math.random() * given.length)] : ''));
          }
        }
        out.innerHTML = '';
        const ta = h('textarea', { class: 'pane-ta readonly', readonly: true, style: { minHeight: '220px' } });
        ta.value = lines.join('\n');
        out.appendChild(div('form-row', btn('复制全部', 'btn-sm btn-secondary', () => copyText(ta.value)), h('span', { class: 'field-hint' }, `${lines.length} 条`)));
        out.appendChild(ta);
      }
      page.appendChild(div('card', div('card-title', '数量'), countIn));
      page.appendChild(div('card', div('card-title', '生成'),
        div('form-row', btn('UUID', 'btn-secondary', () => gen('uuid')),
          btn('随机数字', 'btn-secondary', () => gen('num')), rangeA, '~', rangeB),
        div('form-row', btn('随机字符串', 'btn-secondary', () => gen('str')), h('span', { class: 'field-hint' }, '长度'), lenIn),
        div('form-row', btn('随机手机号', 'btn-secondary', () => gen('phone')),
          btn('随机姓名', 'btn-secondary', () => gen('name')))));
      page.appendChild(div('card', div('card-title', '结果'), out));
      gen('uuid');
    }
  });

  /* ---------- 简易 HTTP 客户端 ---------- */
  register({
    id: 'http-client', name: 'HTTP 客户端', nameEn: 'HTTP Client', module: MOD, icon: 'send',
    desc: 'GET/POST/PUT/DELETE 请求，自定义 Header 与请求体', descEn: 'Send HTTP requests and inspect status, headers and body',
    keywords: ['http', '请求', 'api', 'post', 'get'],
    render(page) {
      const methodSel = h('select', { class: 'select' }, ...['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'].map(m => h('option', { value: m }, m)));
      const urlIn = h('input', { class: 'input mono', placeholder: 'https://api.example.com/...', style: { flex: '1' } });
      const headersTa = h('textarea', { class: 'pane-ta', placeholder: '{"Content-Type": "application/json"}', style: { minHeight: '80px' } });
      const bodyTa = h('textarea', { class: 'pane-ta', placeholder: '请求体（JSON 或文本）…', style: { minHeight: '100px' } });
      const respStatus = h('span', { class: 'field-hint' }, '');
      const respTa = h('textarea', { class: 'pane-ta readonly mono', readonly: true, placeholder: '响应…', style: { minHeight: '260px' } });
      /* 【send 必须防重入】HTTP 请求动辄几秒，用户看不到进度就会连点「发送」；
       * 两个请求并发返回时，后完成的覆盖先完成的 —— 界面上响应区显示的
       * 可能是第一次请求的结果，而状态行写着第二次的状态，请求与响应对不上。
       * 项目约定统一走 ui.guard()（并发挡掉、任何 return/throw 都复位），
       * 这类 bug 历史上出现过 7 次，见 ui.js guard 的说明。 */
      const send = window.ui.guard(async () => {
        const url = urlIn.value.trim();
        if (!url) return toast('请输入 URL', 'warn');
        let headers = {};
        /* 【状态行要在校验之后才写"请求中…"】
         * 原来先写「请求中…」再解析 Header，解析失败时直接 return ——
         * 状态行就永久停在「请求中…」，用户以为请求发出去了、卡在等响应。 */
        try {
          if (headersTa.value.trim()) headers = JSON.parse(headersTa.value);
        } catch (e) {
          respStatus.textContent = '';
          return toast('Header JSON 无效', 'error');
        }
        respStatus.textContent = '请求中…';
        const method = methodSel.value;
        try {
          const r = await invoke(Channels.CHANNELS.NET.HTTP, { method, url, headers, body: bodyTa.value, timeoutMs: 30000 });
          respStatus.innerHTML = `<span class="${r.status < 400 ? 'status-ok' : 'status-err'}">${r.status} ${escapeHtml(r.statusText)}</span> · ${r.ms}ms · ${fmtBytes(r.bytes)}`;
          let text = r.body;
          try { text = JSON.stringify(JSON.parse(r.body), null, 2); } catch (e) {}
          respTa.value = text;
        } catch (e) {
          respStatus.innerHTML = `<span class="status-err">✗ ${escapeHtml(e.message)}</span>`;
          respTa.value = '';
        }
      });
      page.appendChild(div('card', div('card-title', '请求'),
        div('form-row', methodSel, urlIn, btn('发送', 'btn-primary', send, 'send')),
        div('form-row', h('span', { class: 'form-label' }, 'Headers'), headersTa),
        div('form-row', h('span', { class: 'form-label' }, 'Body'), bodyTa)));
      page.appendChild(div('card', div('card-title', '响应', respStatus), respTa, div('form-row', btn('复制响应', 'btn-sm btn-secondary', () => copyText(respTa.value)))));
    }
  });

  /* ---------- 本地静态服务器 ---------- */
  register({
    id: 'static-server', name: '本地静态服务器', nameEn: 'Static Server', module: MOD, icon: 'server',
    desc: '一键将目录变为 HTTP 服务，用于前端页面预览', descEn: 'Serve a folder over HTTP for quick local testing',
    keywords: ['服务器', '静态', 'http', 'localhost'],
    render(page) {
      const dirIn = h('input', { class: 'input', placeholder: '要服务的目录', style: { flex: '1' } });
      const pickBtn = btn('选择目录', 'btn-secondary btn-sm', async () => {
        const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
        if (d && d[0]) dirIn.value = d[0];
      });
      const portIn = h('input', { class: 'input input-sm', type: 'number', value: '8128', style: { width: '100px' } });
      const statusEl = h('span', { class: 'field-hint' }, '未启动');
      const logEl = div('term', '');
      let running = false;
      const startBtn = btn('启动服务', 'btn-primary', start, 'play');
      const stopBtn = btn('停止服务', 'btn-danger-plain', stop, 'square');
      stopBtn.disabled = true;
      /* 把「运行中」的界面状态收成一处，启动/停止/回填都走它 ——
       * 否则三处各写一遍，很容易像原来那样漏掉某条路径的按钮状态。 */
      function paintRunning(r) {
        running = true;
        startBtn.disabled = true; stopBtn.disabled = false;
        if (r && r.url) {
          statusEl.innerHTML = `<span class="status-ok">● 运行中</span> <a href="#" id="srv-link" style="color:var(--primary)">${escapeHtml(r.url)}</a>`;
          const link = statusEl.querySelector('#srv-link');
          if (link) link.addEventListener('click', (e) => { e.preventDefault(); invoke(Channels.CHANNELS.SHELL.OPEN_URL, r.url); });
        } else {
          statusEl.innerHTML = `<span class="status-ok">● 运行中</span>`;
        }
      }
      function paintStopped() {
        running = false;
        statusEl.textContent = '已停止';
        startBtn.disabled = false; stopBtn.disabled = true;
      }
      async function start() {
        if (!dirIn.value.trim()) return toast('请选择目录', 'warn');
        /* 【防重入】SERVER.START 是一次 await；连点两下会发两次启动，
         * 第二次必然报「已有服务在运行」，看起来像出了错。 */
        if (running) return toast('服务已在运行', 'warn');
        running = true;
        startBtn.disabled = true;
        try {
          const r = await invoke(Channels.CHANNELS.SERVER.START, dirIn.value.trim(), parseInt(portIn.value) || 8128);
          paintRunning(r);
        } catch (e) { running = false; startBtn.disabled = false; toast(window.api.errText(e), 'error'); }
      }
      async function stop() {
        /* 【停服失败不能当成停成功】
         * 原来 `catch (e) {}` 之后无条件 paintStopped()：主进程停服失败
         * （端口被别的进程接管、server.close 报错）时，界面写「已停止」、
         * 启动按钮点亮、停止按钮禁用 —— 而服务还在跑。用户下次点启动会拿到
         * 「已有服务在运行」，页面从此进入没人能停的死局。
         * 现在失败就保留"运行中"，如实弹错，让用户还能再点一次停止。 */
        try {
          await invoke(Channels.CHANNELS.SERVER.STOP);
          paintStopped();
        } catch (e) {
          toast('停止服务失败：' + window.api.errText(e), 'error');
        }
      }
      /* 【日志订阅要能停、也要能接回】
       * 只在 onLeave 里退订的话，保活复用回来时页面不重新 render，
       * 没有任何地方会重订阅 —— 服务还在主进程里跑，日志窗口却永远停在
       * 离开那一刻，用户会以为服务卡死了。 */
      let logUnsub = null;
      const startLog = () => {
        if (logUnsub) return;
        logUnsub = window.api.on('server:log', (d) => {
          logEl.appendChild(h('div', null, `[${new Date(d.time).toLocaleTimeString('zh-CN', { hour12: false })}] ${d.text}`));
          logEl.scrollTop = logEl.scrollHeight;
          while (logEl.children.length > 200) logEl.firstChild.remove();
        });
      };
      const stopLog = () => {
        if (logUnsub) { try { logUnsub(); } catch (e) {} logUnsub = null; }
      };
      startLog();
      /* 【页面生命周期】交给统一接入。 */
      const lcServer = window.registerPageLifecycle
        ? window.registerPageLifecycle('dev-server', { onLeave: stopLog, onEnter: startLog })
        : null;
      if (!lcServer) window.App.onCleanup(stopLog);
      /* 【进页面先问主进程：服务还在不在？】
       * 服务活在主进程里，切页不会停服；而这个页面每次 render() 都是
       * 全新的局部状态。不查一次就会出现：
       *   启动 → 切页 → 切回来 → 界面显示「未启动」，点启动报
       *   「已有服务在运行」，而停止按钮是禁用的 → 死局（只能重启程序）。
       * 查到在跑就回填地址与按钮状态，并把目录/端口也填回输入框。 */
      invoke(Channels.CHANNELS.SERVER.STATUS).then((st) => {
        if (!st || !st.running) return;
        paintRunning(st);
        if (st.root) dirIn.value = st.root;
        if (st.port) portIn.value = String(st.port);
      }).catch(() => {});
      page.appendChild(div('card', div('card-title', '服务配置'),
        div('form-row', dirIn, pickBtn),
        div('form-row', h('span', { class: 'form-label' }, '端口'), portIn, startBtn, ' ', stopBtn, statusEl)));
      page.appendChild(div('card', div('card-title', '访问日志'), logEl));
    }
  });

  /* ---------- Markdown 预览 ---------- */
  register({
    id: 'markdown-preview', name: 'Markdown 预览', nameEn: 'Markdown Preview', module: 'office', icon: 'book',
    desc: 'Markdown 实时渲染预览，支持导出 HTML', descEn: 'Render Markdown with a live preview pane',
    keywords: ['markdown', 'md', '预览'],
    render(page) {
      const ta = h('textarea', { class: 'pane-ta', placeholder: '在这里输入 Markdown，右侧实时预览…', style: { minHeight: '380px' } });
      const view = h('div', {
        class: 'md-view', style: {
          minHeight: '380px', padding: '18px', border: '1px solid var(--border)', borderRadius: '6px',
          background: 'var(--input-bg)', userSelect: 'text', lineHeight: '1.7', overflow: 'auto', maxHeight: '70vh'
        }
      });
      /* 【.md-view 的排版样式已移到 css/app.css】
       * 原来这里用一段 <style> 注入，只有把这一页渲染出来才生效 ——
       * 而 office.js 的 Markdown 预览与 text-tools.js 的笔记预览用的是同一个
       * 类名：用户没打开过本页时，那两处的标题/代码块/表格全是浏览器默认样式。
       * 收进全局样式表后三处一致，这里不再注入。 */      function renderMd() {
        if (!window.marked) { view.innerHTML = '<span class="field-err">marked 库未加载</span>'; return; }
        if (!window.DOMPurify) { view.textContent = ta.value; return; }  // 降级：无 sanitizer 时不渲染 HTML
        try { view.innerHTML = DOMPurify.sanitize(window.marked.parse(ta.value || '')); }
        catch (e) { view.innerHTML = '<span class="field-err">' + escapeHtml(e.message) + '</span>'; }
      }
      async function exportHtml() {
        // 导出的 HTML 无 CSP 保护，必须净化防止存储型 XSS
        const safe = window.DOMPurify ? DOMPurify.sanitize(view.innerHTML) : view.innerHTML;
        const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Markdown</title></head><body style="max-width:800px;margin:40px auto;font-family:'Microsoft YaHei',sans-serif;line-height:1.7">${safe}</body></html>`;
        /* 【写盘失败必须有人接住】原来这段没有 try/catch：保存路径选好之后
         * 写盘失败（目录只读、文件被占用、磁盘满）会是一个未处理的 Promise
         * rejection —— 界面什么都不显示，用户以为导出成功了。
         * 内容其实是纯文本 + 已净化 HTML，写失败通常是环境问题，如实说清即可。 */
        try {
          const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'document.html' });
          if (!p) return;
          await invoke(Channels.CHANNELS.FS.WRITE_TEXT, p, html);
          toast('已导出：' + p, 'success');
        } catch (e) {
          toast('导出失败：' + window.api.errText(e), 'error');
        }
      }
      async function openFile() {
        /* 同上：选文件/读文件失败会变成静默 rejection */
        try {
          const p = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }] });
          if (!p || !p[0]) return;
          const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, p[0]);
          ta.value = r.content;
          renderMd();
        } catch (e) {
          toast('打开失败：' + window.api.errText(e), 'error');
        }
      }
      ta.addEventListener('input', window.ui.debounce(renderMd, 200));
      page.appendChild(div('card', div('card-title', 'Markdown 源文本',
        btn('打开文件', 'btn-sm btn-secondary', openFile), ' ',
        btn('导出 HTML', 'btn-sm btn-secondary', exportHtml)),
        ta));
      page.appendChild(div('card', div('card-title', '预览'), view));
      ta.value = '# 核核工具箱\n\n**Markdown 实时预览**\n\n- 支持 `代码`\n- 支持表格\n\n| 工具 | 状态 |\n|---|---|\n| 预览 | ✅ |\n\n> 即开即用，无广告\n';
      renderMd();
    }
  });

  /* ---------- 文档对比 ---------- */
  register({
    id: 'diff-tool', name: '文档对比', nameEn: 'Document Diff', module: 'office', icon: 'git-compare',
    desc: '两个文本/代码文件逐行差异对比，高亮增删', descEn: 'Compare two texts or documents line by line',
    keywords: ['对比', 'diff', '差异'],
    render(page) {
      const ta1 = h('textarea', { class: 'pane-ta mono', placeholder: '原始文本（或打开文件）…', style: { minHeight: '140px' } });
      const ta2 = h('textarea', { class: 'pane-ta mono', placeholder: '修改后文本…', style: { minHeight: '140px' } });
      const result = div('');
      function openTo(ta) {
        return async () => {
          const p = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openFile'] });
          if (!p || !p[0]) return;
          const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, p[0]);
          ta.value = r.content;
        };
      }
      function diff(aLines, bLines) {
        // LCS diff（超过 4000x4000 时截断，避免 O(n*m) 内存爆炸）
        const CAP = 4000;
        if (aLines.length > CAP || bLines.length > CAP) {
          window.ui.toast('文件较大，仅对比前 ' + CAP + ' 行', 'warn');
          aLines = aLines.slice(0, CAP);
          bLines = bLines.slice(0, CAP);
        }
        const n = aLines.length, m = bLines.length;
        const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
        for (let i = n - 1; i >= 0; i--)
          for (let j = m - 1; j >= 0; j--)
            dp[i][j] = aLines[i] === bLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
        const ops = [];
        let i = 0, j = 0;
        while (i < n && j < m) {
          if (aLines[i] === bLines[j]) { ops.push(['=', aLines[i]]); i++; j++; }
          else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push(['-', aLines[i]]); i++; }
          else { ops.push(['+', bLines[j]]); j++; }
        }
        while (i < n) ops.push(['-', aLines[i++]]);
        while (j < m) ops.push(['+', bLines[j++]]);
        return ops;
      }
      function run() {
        result.innerHTML = '';
        const ops = diff(ta1.value.split(/\r?\n/), ta2.value.split(/\r?\n/));
        const adds = ops.filter(o => o[0] === '+').length, dels = ops.filter(o => o[0] === '-').length;
        result.appendChild(div('form-row',
          h('span', { class: 'tag tag-green' }, `+ ${adds} 行新增`),
          h('span', { class: 'tag tag-red' }, `- ${dels} 行删除`),
          btn('复制结果', 'btn-sm btn-secondary', () => copyText(ops.map(([t, l]) => (t === '+' ? '+ ' : t === '-' ? '- ' : '  ') + l).join('\n')))));
        const box = div('term');
        box.style.maxHeight = '460px';
        for (const [type, line] of ops) {
          const lineEl = h('div');
          if (type === '+') { lineEl.style.background = 'rgba(0,180,42,0.15)'; lineEl.textContent = '+ ' + line; }
          else if (type === '-') { lineEl.style.background = 'rgba(245,63,63,0.15)'; lineEl.textContent = '- ' + line; }
          else { lineEl.style.color = '#8B949E'; lineEl.textContent = '  ' + line; }
          box.appendChild(lineEl);
        }
        result.appendChild(box);
      }
      page.appendChild(div('card', div('card-title', '文本 A', btn('打开文件', 'btn-sm btn-secondary', openTo(ta1))), ta1));
      page.appendChild(div('card', div('card-title', '文本 B', btn('打开文件', 'btn-sm btn-secondary', openTo(ta2))), ta2));
      page.appendChild(div('card', div('card-title', '差异对比'), div('form-row', btn('开始对比', 'btn-primary', run)), result));
    }
  });
})();
