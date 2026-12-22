/* 模块：开发调试 —— 取色 / 坐标 / 随机生成 / HTTP / 本地服务器 / Markdown / 文档对比 */
(function () {
  const Channels = window.Channels;   // IPC 通道名常量（见 lib/channels.js）
  const { register } = window.Registry;
  /* eslint-disable-next-line no-unused-vars -- 解构里引入了但没用到的工具函数。它们来自共享模块，整组解构是既有写法；只删某个名字会让这一行与上下游不一致，而 eslint 的 --fix 不处理这种"部分未使用"的解构。留着不影响行为。 */
  const { escapeHtml, div, btn, toast, copyText, fmtBytes, renderTable } = window.ui;
  const { invoke, isDesktop } = window.api;
  const MOD = 'dev';

  /* ---------- 颜色转换器 ---------- */
  const T = (zh, vars) => (typeof TT === 'function' ? TT('dev', zh, vars) : zh);
  register({ i18n: true,
    id: 'color-convert', name: '颜色转换器', nameEn: 'Color Converter', module: MOD, icon: 'droplet',
    desc: 'HEX / RGB / HSL / HSV 互转与预览，配套取色器使用', descEn: 'Convert and preview HEX / RGB / HSL / HSV, pairs with the color picker',
    keywords: ['颜色', 'hex', 'rgb', 'hsl', 'hsv'],
    render(page) {
      const C = window.ColorUtils;
      const preview = h('div', { style: { width: '100%', height: '80px', borderRadius: '8px', border: '1px solid var(--border)' } });
      const inputs = {};
      let updating = false;
      let currentRgb = [22, 93, 255];
      const lumEl = h('div', { style: { marginTop: '8px', fontSize: '14px', fontWeight: 500 } });
      function parseRgbColor(raw) {
        const m = raw.match(/(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/);
        if (!m) throw new Error(T('RGB 需要「r, g, b」三个数字'));
        const rgb = [Number(m[1]), Number(m[2]), Number(m[3])];
        if (rgb.some(x => !Number.isFinite(x) || x < 0 || x > 255)) throw new Error(T('RGB 每个分量必须在 0–255 之间'));
        return rgb.map(Math.round);
      }
      function parseHslHsvColor(raw, from) {
        const m = raw.match(/(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)/);
        if (!m) throw new Error(T('请输入「数字, 数字, 数字」'));
        const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]);
        if (![a, b, c].every(Number.isFinite) || b < 0 || b > 100 || c < 0 || c > 100) {
          throw new Error(T('百分比分量必须在 0–100 之间'));
        }
        const got = from === 'hsl' ? C.hslToRgb(a, b, c) : C.hsvToRgb(a, b, c);
        return got.map((x) => C.clampByte(x));
      }
      function parseCmykColor(raw) {
        const m = raw.match(/(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)\D+(\d+(?:\.\d+)?)/);
        if (!m) throw new Error(T('CMYK 需要「c, m, y, k」四个数字'));
        const vals = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
        if (vals.some((x) => !Number.isFinite(x) || x < 0 || x > 100)) throw new Error(T('CMYK 分量必须在 0–100 之间'));
        return C.cmykToRgb(vals[0], vals[1], vals[2], vals[3]).map((x) => C.clampByte(x));
      }
      function parseColorValue(from, raw) {
        if (from === 'hex') return C.hexToRgb(raw);
        if (from === 'rgb') return parseRgbColor(raw);
        if (from === 'hsl' || from === 'hsv') return parseHslHsvColor(raw, from);
        if (from === 'cmyk') return parseCmykColor(raw);
        throw new Error(T('未知颜色格式'));
      }
      function applyColorValue(from, rgb) {
        const [r, g, b] = rgb;
        currentRgb = [r, g, b];
        const hex = C.rgbToHex(r, g, b);
        preview.style.background = hex;
        const [hh, ss, ll] = C.rgbToHsl(r, g, b);
        const [hv, sv, vv] = C.rgbToHsv(r, g, b);
        const [cc, mm, yy, kk] = C.rgbToCmyk(r, g, b);
        if (from !== 'hex') inputs.hex.value = hex;
        if (from !== 'rgb') inputs.rgb.value = `${r}, ${g}, ${b}`;
        if (from !== 'hsl') inputs.hsl.value = `${hh}, ${ss}%, ${ll}%`;
        if (from !== 'hsv') inputs.hsv.value = `${hv}, ${sv}%, ${vv}%`;
        if (from !== 'cmyk') inputs.cmyk.value = `${cc}%, ${mm}%, ${yy}%, ${kk}%`;
        lumEl.textContent = T('亮度参考文本 · 对比度自检（点击色块可复制）');
        lumEl.style.color = hex;
        renderDerived(rgb);
      }
      function update(from, val) {
        if (updating) return;
        updating = true;
        try {
          const raw = String(val == null ? '' : val).trim();
          if (!raw) { lumEl.textContent = ''; updating = false; return; }
          applyColorValue(from, parseColorValue(from, raw));
        } catch (e) {
          /* 【非法输入不能静默】原来这里只有空 catch：用户把 HEX 写成
           * `#12`、RGB 写成 `999,0,0` 时，预览仍停在上一组颜色、亮度文本
           * 也仍是上一组的颜色 —— 看起来像“输入生效了”，实际什么都没变。
           * 明确说格式不对，避免照着旧值去复制。 */
          lumEl.textContent = T('格式不正确：') + (e && e.message ? e.message : T('HEX 用 #RRGGBB，RGB/HSL/HSV/CMYK 用逗号分隔数字'));
          lumEl.style.color = 'var(--danger-text, #C62828)';
        }
        updating = false;
      }
      const defs = [['hex', 'HEX', '#165DFF'], ['rgb', 'RGB', '22, 93, 255'], ['hsl', 'HSL', '217, 100%, 55%'], ['hsv', 'HSV', '218, 91%, 100%'], ['cmyk', 'CMYK', '0%, 91%, 100%, 0%']];
      const card = div('card', div('card-title', T('颜色')), preview, lumEl);
      for (const [key, label, def] of defs) {
        const inp = h('input', { class: 'input mono input-sm', value: def, style: { width: '200px' } });
        inputs[key] = inp;
        inp.addEventListener('input', () => update(key, inp.value));
        card.appendChild(div('form-row', h('span', { class: 'form-label' }, label), inp,
          btn(T('复制'), 'btn-sm btn-text', () => copyText(inp.value))));
      }
      page.appendChild(card);

      function swatch(hex, label) {
        const box = div('');
        box.style.cssText = 'width:112px;border:1px solid var(--border);border-radius:8px;overflow:hidden;cursor:pointer;background:var(--card-bg);';
        const color = div('');
        color.style.cssText = 'height:52px;background:' + hex + ';border-bottom:1px solid var(--border);';
        const meta = div('');
        meta.style.cssText = 'padding:6px 8px;line-height:1.35;';
        const nameEl = h('div', { style: { fontSize: '12px', fontWeight: '500' } }, label);
        const hexEl = h('div', { class: 'mono', style: { fontSize: '11px', color: 'var(--text-2)' } }, hex);
        meta.appendChild(nameEl); meta.appendChild(hexEl);
        box.appendChild(color); box.appendChild(meta);
        box.title = T('点击复制 ') + hex;
        box.addEventListener('click', () => { copyText(hex); toast(T('已复制 ') + hex, 'success'); });
        return box;
      }

      const targetIn = h('input', { class: 'input mono input-sm', value: '#FFFFFF', style: { width: '200px' } });
      const contrastPreview = div('form-row');
      contrastPreview.style.gap = '10px';
      const contrastEl = div('field-hint', '');
      contrastEl.style.whiteSpace = 'pre-wrap';
      const contrastCard = div('card', div('card-title', T('WCAG 对比度')),
        div('form-row', h('span', { class: 'form-label' }, T('对比色')), targetIn,
          btn(T('复制'), 'btn-sm btn-text', () => copyText(targetIn.value))),
        contrastPreview, contrastEl);
      page.appendChild(contrastCard);

      const paletteBox = div('form-row');
      paletteBox.style.cssText = 'flex-wrap:wrap;gap:8px;';
      page.appendChild(div('card', div('card-title', T('色板（点击色块复制 HEX）')), paletteBox));

      const blindBox = div('form-row');
      blindBox.style.cssText = 'flex-wrap:wrap;gap:8px;';
      page.appendChild(div('card', div('card-title', T('色盲视觉模拟（点击色块复制 HEX）')), blindBox));

      function updateContrast() {
        contrastPreview.innerHTML = '';
        contrastEl.style.color = '';
        try {
          const [r, g, b] = C.hexToRgb(targetIn.value.trim());
          const ratio = C.contrastRatio(currentRgb, [r, g, b]);
          const lv = C.wcagLevels(ratio);
          const baseHex = C.rgbToHex(...currentRgb);
          const targetHex = C.rgbToHex(r, g, b);
          const sample = (bg, fg) => {
            const s = div('', T('示例文字 Aa'));
            s.style.cssText = 'flex:1;min-height:64px;display:flex;align-items:center;justify-content:center;border-radius:8px;border:1px solid var(--border);font-weight:600;background:' + bg + ';color:' + fg + ';';
            return s;
          };
          contrastPreview.appendChild(sample(baseHex, targetHex));
          contrastPreview.appendChild(sample(targetHex, baseHex));
          const mark = (ok) => ok ? '✓' : '✗';
          contrastEl.textContent = T('对比度 ') + ratio.toFixed(2) + ' : 1　'
            + T('AA 正文 ') + mark(lv.aaNormal) + T('　AA 大字 ') + mark(lv.aaLarge)
            + T('　AAA 正文 ') + mark(lv.aaaNormal) + T('　AAA 大字 ') + mark(lv.aaaLarge);
          contrastEl.style.color = lv.aaNormal ? 'var(--success-text)' : 'var(--warning-text)';
        } catch (e) {
          contrastEl.textContent = T('对比色格式不正确：') + (e && e.message ? e.message : T('HEX 用 #RRGGBB'));
          contrastEl.style.color = 'var(--danger-text, #C62828)';
        }
      }

      function renderDerived(rgb) {
        paletteBox.innerHTML = '';
        for (const item of C.palette(rgb)) paletteBox.appendChild(swatch(item.hex, item.name));
        blindBox.innerHTML = '';
        const labels = {
          protanopia: T('红色盲 Protanopia'),
          deuteranopia: T('绿色盲 Deuteranopia'),
          tritanopia: T('蓝色盲 Tritanopia'),
          achromatopsia: T('全色盲 Achromatopsia'),
        };
        for (const type of C.COLOR_BLIND_TYPES) {
          const sim = C.simulateColorBlind(rgb, type);
          blindBox.appendChild(swatch(C.rgbToHex(...sim), labels[type] || type));
        }
        updateContrast();
      }

      targetIn.addEventListener('input', updateContrast);
      update('hex', '#165DFF');
    }
  });

  /* ---------- 屏幕取色器 ---------- */
  register({ i18n: true,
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
      /* 【取色流程也要有代次与单飞】
       * 原实现只清了「已经建好的遮罩」，没有管「截图还在路上」的那一段：
       *   · 连点两次「开始取色」会并发两次 SCREEN.CAPTURE，两个遮罩叠在一起，
       *     pickCleanup 只留最后一个，先建的那个再也清不掉；
       *   · 截图 await 期间切页，onLeave 时 pickCleanup 还是 null，什么也没清；
       *     await 回来后仍会把遮罩挂到已经换掉的页面上。
       * 与媒体页的 runToken 同口径：每次取色拿一个代次，离页/重入都作废；
       * 作废后即使截图回来也只 remove 临时 img，不再碰 DOM。 */
      let pickSeq = 0;
      let picking = false;
      const dropPick = () => {
        pickSeq++;
        picking = false;
        if (!pickCleanup) return;
        const fn = pickCleanup;
        pickCleanup = null;
        try { fn(); } catch (e) { /* 切页清理失败不影响主功能 */ }
      };
      /* 【页面生命周期】交给统一接入（模块缺失时是空壳，但 onLeave 仍执行）。 */
      const lcPicker = window.registerPageLifecycle
        ? window.registerPageLifecycle('color-picker', { onLeave: dropPick })
        : null;
      if (!lcPicker) window.App.onCleanup(dropPick);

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
          historyBox.appendChild(div('field-hint', T('取到的颜色会出现在这里，最多保留 ') + HISTORY_MAX + T(' 个')));
          return;
        }
        history.forEach((c) => {
          const chip = div('color-chip');
          chip.style.background = c.hex;
          chip.title = (c.hex || rgbToHex(c.r, c.g, c.b))
            + ' · rgb(' + c.r + ', ' + c.g + ', ' + c.b + ')';
          window.ui.makeButtonLike(chip, T('颜色 ') + c.hex);
          /* 点击回填到主取色区，方便"再取一个对比"或复制别的格式 */
          chip.addEventListener('click', () => {
            /* 回填到主取色区：只有 preview 与 valEl 两个展示位，
             * 不像 color-convert 那样有四组输入框。 */
            preview.style.background = c.hex;
            valEl.innerHTML = '<span class="mono" style="user-select:text">'
              + c.hex + ' · rgb(' + c.r + ', ' + c.g + ', ' + c.b + ')</span> ';
            valEl.appendChild(btn(T('复制 HEX'), 'btn-sm btn-text', () => copyText(c.hex)));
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
          [T('CSS 变量'), cssVarOf(hex)],
          ['Win32 COLORREF', colorRefOf(r, g, b)],
        ];
        for (const [label, val] of rows) {
          formatsBox.appendChild(div('form-row',
            h('span', { class: 'form-label', style: { minWidth: '110px' } }, label),
            h('code', { class: 'mono', style: { flex: '1', userSelect: 'text' } }, val),
            btn(T('复制'), 'btn-sm btn-text', () => copyText(val))));
        }
      }

      async function pick() {
        if (!isDesktop) return toast(T('桌面端可用（需要屏幕捕获）'), 'warn');
        if (picking) return;
        picking = true;
        const my = ++pickSeq;
        let shot = null;
        try {
          const cap = await invoke(Channels.CHANNELS.SCREEN.CAPTURE);
          if (my !== pickSeq) return;
          shot = h('img', { src: cap.dataUrl, style: { position: 'fixed', left: '-9999px', top: '-9999px' } });
          document.body.appendChild(shot);
          /* 图片加载失败时 onload 永远不会触发；只等 800ms 超时的话，
           * 后面会拿 0×0 的画布继续建遮罩，表现为“取色器打开了但取不到色”。
           * onerror 也 resolve，随后统一按 naturalWidth 判断并给出明确错误。 */
          await new Promise((resolve) => {
            if (shot.complete && shot.naturalWidth) return resolve();
            shot.onload = resolve;
            shot.onerror = resolve;
            setTimeout(resolve, 800);
          });
          if (my !== pickSeq) return;
          if (!shot.naturalWidth || !shot.naturalHeight) throw new Error(T('屏幕截图加载失败（图片为空或格式不受支持）'));
          const canvas = h('canvas');
          canvas.width = shot.naturalWidth; canvas.height = shot.naturalHeight;
          const c2d = window.Canvas2d.get(canvas);
          if (!c2d) throw new Error(T('屏幕截图无法创建画布'));
          c2d.drawImage(shot, 0, 0);
          shot.remove();
          shot = null;
          // 放大镜遮罩
          const mask = div('pick-overlay');
          const mag = h('canvas', { class: 'pick-magnifier' });
          mag.width = 160; mag.height = 160;
          const info = div('pick-info', T('移动鼠标取色，点击确认，Esc 取消'));
          document.body.appendChild(mask); document.body.appendChild(mag); document.body.appendChild(info);
          const ctx = window.Canvas2d.get(mag);
          if (!ctx) {
            mask.remove(); mag.remove(); info.remove();
            throw new Error(T('放大镜无法创建画布'));
          }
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
            /* 放大镜 160×160，贴着鼠标右下放；靠近屏幕右下角时必须夹回
             * 视口内，否则取色器自己的放大镜和说明会跑到屏幕外，用户看不到色值。 */
            const vw = window.innerWidth, vh = window.innerHeight;
            const mx = Math.min(Math.max(8, e.clientX + 20), Math.max(8, vw - 168));
            const myTop = Math.min(Math.max(8, e.clientY + 20), Math.max(8, vh - 168));
            mag.style.left = mx + 'px';
            mag.style.top = myTop + 'px';
            info.style.left = mx + 'px';
            info.style.top = Math.min(myTop + 172, Math.max(8, vh - 28)) + 'px';
            if (!pt.inRange) {
              info.textContent = T('已超出屏幕范围（鼠标在其他显示器上）');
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
            if (!cur.inRange) { toast(T('已超出屏幕范围，请把鼠标移到被截取的显示器上'), 'warn'); return; }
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
              valEl.appendChild(btn(T('复制 HEX'), 'btn-sm btn-text', () => copyText(hex)));
            } catch (err) { toast(T('取色失败'), 'error'); }
            cleanup();
          }
          function onKey(e) { if (e.key === 'Escape') cleanup(); }
          function cleanup() {
            mask.remove(); mag.remove(); info.remove();
            document.removeEventListener('mousemove', onMove); document.removeEventListener('keydown', onKey); mask.removeEventListener('click', onClick);
            /* 清空槽位：否则切页时会对已经清理过的对象再 remove 一次 */
            if (pickCleanup === cleanup) pickCleanup = null;
            if (pickSeq === my) picking = false;
          }
          /* 【只更新槽位，不要再往 onCleanup 里塞新闭包】见上面 pickCleanup 的说明 */
          pickCleanup = cleanup;
          mask.addEventListener('mousemove', onMove);
          mask.addEventListener('click', onClick);
          document.addEventListener('keydown', onKey);
        } catch (e) {
          if (my === pickSeq) toast(window.api.errText(e), 'error');
        } finally {
          if (shot) shot.remove();
          if (my === pickSeq) picking = false;
        }
      }
      page.appendChild(div('card', div('card-title', T('取色')),
        btn(T('开始取色'), 'btn-primary btn-lg', pick, 'target'),
        div('form-row', preview, valEl),
        div('field-hint', T('点击后截取当前屏幕，在放大镜中选取像素颜色，按 Esc 退出'))));
      page.appendChild(div('card', div('card-title', T('复制为')),
        div('field-hint', T('取色后这里会出现各种可直接粘贴的写法')),
        formatsBox));
      page.appendChild(div('card', div('card-title', T('历史色板')),
        div('field-hint', T('点色块可回填到上方并查看各格式')),
        historyBox,
        div('form-row', btn(T('清空历史'), 'btn-sm btn-text', () => {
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
  register({ i18n: true,
    id: 'coords-picker', name: '屏幕坐标拾取', nameEn: 'Screen Coordinates', module: MOD, icon: 'crosshair',
    desc: '实时获取鼠标屏幕坐标（DIP 与物理像素）', descEn: 'Read the live mouse position in DIPs and physical pixels',
    keywords: ['坐标', '鼠标', '屏幕'],
    render(page) {
      const xEl = h('div', { class: 'stat-num' }, '--');
      const yEl = h('div', { class: 'stat-num' }, '--');
      const pxEl = h('div', { class: 'stat-num' }, '--');
      const pyEl = h('div', { class: 'stat-num' }, '--');
      let timer = null;
      /* 【轮询也要有代次】关掉开关或离页时，setInterval 已发出但还没回来的
       * SCREEN.CURSOR 仍会写 DOM：用户看到开关是关的，数字却跳了一下。
       * 离页后写旧节点虽然不报错，但复用页面时会污染新一轮的初始值。 */
      let timerSeq = 0;
      const stopTimer = () => {
        timerSeq++;
        if (timer) { clearInterval(timer); timer = null; }
        try { sw.set(false); } catch (e) {}
      };
      /* 【页面生命周期】交给统一接入。 */
      const lcTimer = window.registerPageLifecycle
        ? window.registerPageLifecycle('dev-timer', { onLeave: stopTimer })
        : null;
      if (!lcTimer) window.App.onCleanup(stopTimer);
      const sw = window.ui.switchEl(false, (v) => {
        if (v) {
          if (!isDesktop) { sw.set(false); return toast(T('桌面端可用'), 'warn'); }
          const my = ++timerSeq;
          timer = setInterval(async () => {
            try {
              const r = await invoke(Channels.CHANNELS.SCREEN.CURSOR);
              if (my !== timerSeq) return;
              xEl.textContent = String(r.x); yEl.textContent = String(r.y);
              pxEl.textContent = String(Math.round((r.x - r.display.bounds.x) * r.display.scaleFactor));
              pyEl.textContent = String(Math.round((r.y - r.display.bounds.y) * r.display.scaleFactor));
            } catch (e) {}
          }, 100);
        } else stopTimer();
      });
      /* 4 个数字块在 560px 工具窗里固定 4 列会挤到标签换行；
       * auto-fit + 120px 下限让窄窗自动落成 3 列（第四块换行），宽窗仍是 4 列。 */
      const grid = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '16px' } });
      grid.appendChild(div('', h('div', { class: 'field-hint' }, 'X (DIP)'), xEl));
      grid.appendChild(div('', h('div', { class: 'field-hint' }, 'Y (DIP)'), yEl));
      grid.appendChild(div('', h('div', { class: 'field-hint' }, T('X (物理像素)')), pxEl));
      grid.appendChild(div('', h('div', { class: 'field-hint' }, T('Y (物理像素)')), pyEl));
      page.appendChild(div('card', div('card-title', T('实时坐标')),
        div('form-row', h('span', { class: 'form-label' }, T('开始')), sw, h('span', { class: 'field-hint' }, T('开启后移动鼠标查看实时坐标'))),
        grid));
    }
  });

  /* ---------- 随机生成器 ---------- */
  register({ i18n: true,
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
      function randomNumberLine() {
        /* 【上限 0 是合法值】旧写法 `parseInt(rangeB.value) || 100` 会把
         * 用户填的 0 改成 100，想生成 0~0 的水印编号时永远得到 0~100。 */
        const aRaw = parseInt(rangeA.value, 10), bRaw = parseInt(rangeB.value, 10);
        let a = Number.isFinite(aRaw) ? aRaw : 0, b = Number.isFinite(bRaw) ? bRaw : 100;
        /* 【下限大于上限时要对调】原来直接算 b-a+1：用户把 100 填在前、
         * 10 填在后时 b-a+1 = -89，Math.random() 乘负数得到负值，
         * 「随机数」就变成了小于下限的数（100~10 会生成 10 以下的数）。
         * 对调是最符合直觉的处理：用户只是把区间写反了。 */
        if (a > b) { const t = a; a = b; b = t; }
        return String(Math.floor(Math.random() * (b - a + 1)) + a);
      }
      function prepareStringGen(n) {
        const STR_TOTAL_CAP = 2 * 1000 * 1000;
        const wantLen = parseInt(lenIn.value, 10) || 16;
        const len = Math.max(1, Math.min(65536, wantLen));
        /* 首次进入字符串分支时按总量上限收紧条数（见 STR_TOTAL_CAP 的说明） */
        const maxByCap = Math.max(1, Math.floor(STR_TOTAL_CAP / len));
        if (n > maxByCap) {
          toast(T('长度 {v0} 时最多生成 {v1} 条（总量 200 万字符），已按上限截断', { v0: len, v1: maxByCap }), 'warn', 3000);
          n = maxByCap;
        }
        /* 【提示只能弹一次】原来这句在 1000 次的循环体里：长度填 10 万时
         * 每生成一条就 toast 一次「长度上限 65536」，屏幕被同一条提示糊满、
         * 生成过程也被拖慢。只在第一条时提示。 */
        if (wantLen > len) toast(T('长度上限 65536'), 'warn');
        return { n, len };
      }
      function randomStringLine(len) {
        const cs = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        const arr = new Uint32Array(len);
        const CHUNK = 16384;
        for (let i = 0; i < len; i += CHUNK) {
          crypto.getRandomValues(arr.subarray(i, Math.min(i + CHUNK, len)));
        }
        return [...arr].map(x => cs[x % cs.length]).join('');
      }
      function randomPhoneLine() {
        const prefixes = ['130','131','132','133','135','136','137','138','139','150','151','152','155','157','158','159','170','176','177','178','180','181','182','185','186','187','188','189','191','198'];
        const p = prefixes[Math.floor(Math.random() * prefixes.length)];
        return p + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
      }
      function randomNameLine() {
        const surnames = '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜';
        const given = '伟芳娜秀英敏静丽强磊军洋勇艳杰娟涛明超霞平刚桂华建文军鑫宇浩然子轩雨桐思远';
        return surnames[Math.floor(Math.random() * surnames.length)] + given[Math.floor(Math.random() * given.length)] + (Math.random() > 0.5 ? given[Math.floor(Math.random() * given.length)] : '');
      }
      function showGenResult(lines) {
        out.innerHTML = '';
        const ta = h('textarea', { class: 'pane-ta readonly', readonly: true, style: { minHeight: '220px' } });
        ta.value = lines.join('\n');
        out.appendChild(div('form-row', btn(T('复制全部'), 'btn-sm btn-secondary', () => copyText(ta.value)), h('span', { class: 'field-hint' }, T('{v0} 条', { v0: lines.length }))));
        out.appendChild(ta);
      }
      function gen(kind) {
        let n = Math.min(1000, Math.max(1, parseInt(countIn.value) || 10));
        let strLen = 0;
        if (kind === 'str') {
          const cfg = prepareStringGen(n);
          n = cfg.n; strLen = cfg.len;
        }
        const lines = [];
        /* 【条数 × 长度 才是真正的规模】
         * 两个上限各自合法时叠起来仍然能爆：1000 条 × 65536 字符 = 6500 万字符
         * （约 130MB 的字符串），拼进 textarea 会让整个页面卡死几十秒甚至 OOM。
         * 这里加一个总量上限，按长度反推最多能生成几条，并如实告知被截断。 */
        for (let i = 0; i < n; i++) {
          if (kind === 'uuid') lines.push(uuid());
          else if (kind === 'num') lines.push(randomNumberLine());
          else if (kind === 'str') lines.push(randomStringLine(strLen));
          else if (kind === 'phone') lines.push(randomPhoneLine());
          else if (kind === 'name') lines.push(randomNameLine());
        }
        showGenResult(lines);
      }
      page.appendChild(div('card', div('card-title', T('数量')), countIn));
      page.appendChild(div('card', div('card-title', T('生成')),
        div('form-row', btn('UUID', 'btn-secondary', () => gen('uuid')),
          btn(T('随机数字'), 'btn-secondary', () => gen('num')), rangeA, '~', rangeB),
        div('form-row', btn(T('随机字符串'), 'btn-secondary', () => gen('str')), h('span', { class: 'field-hint' }, T('长度')), lenIn),
        div('form-row', btn(T('随机手机号'), 'btn-secondary', () => gen('phone')),
          btn(T('随机姓名'), 'btn-secondary', () => gen('name')))));
      page.appendChild(div('card', div('card-title', T('结果')), out));
      gen('uuid');
    }
  });

  /* ---------- 简易 HTTP 客户端 ---------- */
  register({ i18n: true,
    id: 'http-client', name: 'HTTP 客户端', nameEn: 'HTTP Client', module: MOD, icon: 'send',
    desc: 'GET/POST/PUT/DELETE 请求，自定义 Header 与请求体', descEn: 'Send HTTP requests and inspect status, headers and body',
    keywords: ['http', '请求', 'api', 'post', 'get'],
    render(page) {
      const methodSel = h('select', { class: 'select' }, ...['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'].map(m => h('option', { value: m }, m)));
      const urlIn = h('input', { class: 'input mono', placeholder: 'https://api.example.com/...', style: { flex: '1' } });
      const headersTa = h('textarea', { class: 'pane-ta', placeholder: '{"Content-Type": "application/json"}', style: { minHeight: '80px' } });
      const bodyTa = h('textarea', { class: 'pane-ta', placeholder: T('请求体（JSON 或文本）…'), style: { minHeight: '100px' } });
      const respStatus = h('span', { class: 'field-hint' }, '');
      const respTa = h('textarea', { class: 'pane-ta readonly mono', readonly: true, placeholder: T('响应…'), style: { minHeight: '260px' } });
      /* 【send 必须防重入】HTTP 请求动辄几秒，用户看不到进度就会连点「发送」；
       * 两个请求并发返回时，后完成的覆盖先完成的 —— 界面上响应区显示的
       * 可能是第一次请求的结果，而状态行写着第二次的状态，请求与响应对不上。
       * 项目约定统一走 ui.guard()（并发挡掉、任何 return/throw 都复位），
       * 这类 bug 历史上出现过 7 次，见 ui.js guard 的说明。 */
      const send = window.ui.guard(async () => {
        const url = urlIn.value.trim();
        if (!url) return toast(T('请输入 URL'), 'warn');
        let headers = {};
        /* 【状态行要在校验之后才写"请求中…"】
         * 原来先写「请求中…」再解析 Header，解析失败时直接 return ——
         * 状态行就永久停在「请求中…」，用户以为请求发出去了、卡在等响应。 */
        try {
          if (headersTa.value.trim()) headers = JSON.parse(headersTa.value);
        } catch (e) {
          respStatus.textContent = '';
          return toast(T('Header JSON 无效'), 'error');
        }
        respStatus.textContent = T('请求中…');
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
      page.appendChild(div('card', div('card-title', T('请求')),
        div('form-row', methodSel, urlIn, btn(T('发送'), 'btn-primary', send, 'send')),
        div('form-row', h('span', { class: 'form-label' }, 'Headers'), headersTa),
        div('form-row', h('span', { class: 'form-label' }, 'Body'), bodyTa)));
      page.appendChild(div('card', div('card-title', T('响应'), respStatus), respTa, div('form-row', btn(T('复制响应'), 'btn-sm btn-secondary', () => copyText(respTa.value)))));
    }
  });

  /* ---------- 本地静态服务器 ---------- */
  register({ i18n: true,
    id: 'static-server', name: '本地静态服务器', nameEn: 'Static Server', module: MOD, icon: 'server',
    desc: '一键将目录变为 HTTP 服务，用于前端页面预览', descEn: 'Serve a folder over HTTP for quick local testing',
    keywords: ['服务器', '静态', 'http', 'localhost'],
    render(page) {
      const dirIn = h('input', { class: 'input', placeholder: T('要服务的目录'), style: { flex: '1' } });
      const pickBtn = btn(T('选择目录'), 'btn-secondary btn-sm', async () => {
        try {
          const d = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openDirectory'] });
          if (d && d[0]) dirIn.value = d[0];
        } catch (e) {
          if (dirIn.isConnected) toast(T('打开目录选择框失败：') + String((e && e.message) || e), 'error');
        }
      });
      const portIn = h('input', { class: 'input input-sm', type: 'number', value: '8128', style: { width: '100px' } });
      const statusEl = h('span', { class: 'field-hint' }, T('未启动'));
      const logEl = div('term', '');
      let running = false;
      const startBtn = btn(T('启动服务'), 'btn-primary', start, 'play');
      const stopBtn = btn(T('停止服务'), 'btn-danger-plain', stop, 'square');
      stopBtn.disabled = true;
      /* 把「运行中」的界面状态收成一处，启动/停止/回填都走它 ——
       * 否则三处各写一遍，很容易像原来那样漏掉某条路径的按钮状态。 */
      function paintRunning(r) {
        running = true;
        startBtn.disabled = true; stopBtn.disabled = false;
        if (r && r.url) {
          statusEl.innerHTML = T('<span class="status-ok">● 运行中</span> <a href="#" id="srv-link" style="color:var(--primary-text)">{v0}</a>', { v0: escapeHtml(r.url) });
          const link = statusEl.querySelector('#srv-link');
          if (link) link.addEventListener('click', (e) => {
            e.preventDefault();
            try { invoke(Channels.CHANNELS.SHELL.OPEN_URL, r.url).catch((err) => toast(window.api.errText(err), 'error')); }
            catch (err) { toast(window.api.errText(err), 'error'); }
          });
        } else {
          statusEl.innerHTML = T('<span class="status-ok">● 运行中</span>');
        }
      }
      function paintStopped() {
        running = false;
        statusEl.textContent = T('已停止');
        startBtn.disabled = false; stopBtn.disabled = true;
      }
      async function start() {
        if (!dirIn.value.trim()) return toast(T('请先选择目录'), 'warn');
        /* 【防重入】SERVER.START 是一次 await；连点两下会发两次启动，
         * 第二次必然报「已有服务在运行」，看起来像出了错。 */
        if (running) return toast(T('服务已在运行'), 'warn');
        const pRaw = parseInt(portIn.value, 10);
        const port = Number.isFinite(pRaw) ? pRaw : 8128;
        /* 0、负数和 65536 以上都不是合法端口；不要交给主进程去 listen
         * 再抛一句难懂的 EACCES/EADDRINUSE，先在界面上说清楚。 */
        if (port < 1 || port > 65535) return toast(T('端口必须在 1–65535 之间'), 'warn');
        running = true;
        startBtn.disabled = true;
        try {
          const r = await invoke(Channels.CHANNELS.SERVER.START, dirIn.value.trim(), port);
          if (!pageAlive) return;
          paintRunning(r);
        } catch (e) {
          if (!pageAlive) return;
          running = false; startBtn.disabled = false; toast(window.api.errText(e), 'error');
        }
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
          if (!pageAlive) return;
          paintStopped();
        } catch (e) {
          if (!pageAlive) return;
          toast(T('停止服务失败：') + window.api.errText(e), 'error');
        }
      }
      /* 【日志订阅要能停、也要能接回】
       * 只在 onLeave 里退订的话，保活复用回来时页面不重新 render，
       * 没有任何地方会重订阅 —— 服务还在主进程里跑，日志窗口却永远停在
       * 离开那一刻，用户会以为服务卡死了。 */
      let logUnsub = null;
      /* 【页面保活时 isConnected 骗不了人】页面被缓存起来而不是销毁时，
       * 旧节点仍然 isConnected；迟到的 STATUS 失败/日志会写进隐藏页，
       * 下次复用又带着上一次的错误状态回来。显式记一个前台标志。 */
      let pageAlive = true;
      /* 【进页/回页都要问主进程：服务还在不在？】
       * 服务活在主进程里，切页不会停服；而这个页面每次 render() 都是
       * 全新的局部状态。不查一次就会出现：
       *   启动 → 切页 → 切回来 → 界面显示「未启动」，点启动报
       *   「已有服务在运行」，而停止按钮是禁用的 → 死局（只能重启程序）。
       * 查到在跑就回填地址与按钮状态，并把目录/端口也填回输入框。
       * 【回页必须重查】保活复用不会重新 render，首次查询若刚好在离页期间
       * 返回会被 pageAlive 丢弃，不重查的话页面永远停在「未启动」。 */
      async function syncServerStatus() {
        try {
          const st = await invoke(Channels.CHANNELS.SERVER.STATUS);
          /* 页面已经被换成别的工具：不要再往旧节点写状态。 */
          if (!pageAlive || !dirIn.isConnected) return;
          if (st && st.running) {
            paintRunning(st);
            if (st.root) dirIn.value = st.root;
            if (st.port) portIn.value = String(st.port);
            return;
          }
          /* 界面以为在运行（例如离页期间启动/停止晚到），按主进程真实状态复位。 */
          if (running) paintStopped();
        } catch (e) {
          /* 【状态查询失败不能显示成「未启动」】
           * 服务在主进程里可能还在跑；页面若照常显示「未启动」，用户点启动会
           * 拿到「已有服务在运行」，而停止按钮是禁用的 —— 正是注释里那个死局。
           * 至少要把「查不到」如实显示出来，别让用户以为自己看到的是确定状态。 */
          if (!pageAlive || !dirIn.isConnected) return;
          statusEl.textContent = T('状态查询失败：') + String((e && e.message) || e);
          toast(T('无法查询本地服务状态：') + String((e && e.message) || e), 'warn');
          /* 【给用户一条退路】查不到状态时若仍让「启动」可点、把「停止」禁用，
           * 服务实际在跑的话就会卡在「启动报已有服务、停止点不了」。
           * 保持未知态：禁止再启动，但允许点停止（对没在跑的服务是空操作）。 */
          running = true;
          startBtn.disabled = true;
          stopBtn.disabled = false;
        }
      }
      const startLog = () => {
        if (logUnsub) return;
        logUnsub = window.api.on('server:log', (d) => {
          if (!pageAlive) return;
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
        ? window.registerPageLifecycle('dev-server', {
          onLeave() { pageAlive = false; stopLog(); },
          onEnter() { pageAlive = true; startLog(); syncServerStatus(); },
        })
        : null;
      if (!lcServer) {
        window.App.onCleanup(() => { pageAlive = false; stopLog(); });
      }
      syncServerStatus();
      page.appendChild(div('card', div('card-title', T('服务配置')),
        div('form-row', dirIn, pickBtn),
        div('form-row', h('span', { class: 'form-label' }, T('端口')), portIn, startBtn, ' ', stopBtn, statusEl)));
      page.appendChild(div('card', div('card-title', T('访问日志')), logEl));
    }
  });

  /* ---------- Markdown 预览 ---------- */
  register({ i18n: true,
    id: 'markdown-preview', name: 'Markdown 预览', nameEn: 'Markdown Preview', module: 'office', icon: 'book',
    desc: 'Markdown 实时渲染预览，支持导出 HTML', descEn: 'Render Markdown with a live preview pane',
    keywords: ['markdown', 'md', '预览'],
    render(page) {
      const alive = () => page.isConnected !== false;
      const ta = h('textarea', { class: 'pane-ta', placeholder: T('在这里输入 Markdown，右侧实时预览…'), style: { minHeight: '380px' } });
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
       * 收进全局样式表后三处一致，这里不再注入。 */      let mdSeq = 0;
      function paintMd() {
        if (!window.marked) { view.innerHTML = '<span class="field-err">' + T('marked 库未加载') + '</span>'; return; }
        if (!window.DOMPurify) { view.textContent = ta.value; return; }  // 降级：无 sanitizer 时不渲染 HTML
        try { view.innerHTML = DOMPurify.sanitize(window.marked.parse(ta.value || '')); }
        catch (e) { view.innerHTML = '<span class="field-err">' + escapeHtml(e.message) + '</span>'; }
      }
      function renderMd() {
        const my = ++mdSeq;
        const p = window.LazyLib ? window.LazyLib.ensure('markdown') : Promise.resolve();
        p.then(() => {
          if (my !== mdSeq || !alive()) return;
          paintMd();
        }).catch(() => {
          if (my !== mdSeq || !alive()) return;
          if (window.marked) paintMd();
          else view.innerHTML = '<span class="field-err">' + T('marked 库未加载') + '</span>';
        });
      }
      async function exportHtml() {
        if (window.LazyLib) await window.LazyLib.ensure('markdown').catch(() => {});
        if (!alive()) return;
        // 导出的 HTML 无 CSP 保护，必须净化防止存储型 XSS
        const safe = window.DOMPurify ? DOMPurify.sanitize(view.innerHTML) : view.innerHTML;
        const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Markdown</title></head><body style="max-width:800px;margin:40px auto;font-family:'Microsoft YaHei',sans-serif;line-height:1.7">${safe}</body></html>`;
        /* 【写盘失败必须有人接住】原来这段没有 try/catch：保存路径选好之后
         * 写盘失败（目录只读、文件被占用、磁盘满）会是一个未处理的 Promise
         * rejection —— 界面什么都不显示，用户以为导出成功了。
         * 内容其实是纯文本 + 已净化 HTML，写失败通常是环境问题，如实说清即可。 */
        try {
          const p = await invoke(Channels.CHANNELS.DIALOG.SAVE, { defaultPath: 'document.html' });
          if (!p || !alive()) return;
          await invoke(Channels.CHANNELS.FS.WRITE_TEXT, p, html);
          if (alive()) toast(T('已导出：') + p, 'success');
        } catch (e) {
          if (alive()) toast(T('导出失败：') + window.api.errText(e), 'error');
        }
      }
      async function openFile() {
        /* 同上：选文件/读文件失败会变成静默 rejection */
        try {
          const p = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }] });
          if (!p || !p[0] || !alive()) return;
          const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, p[0]);
          if (!alive()) return;
          ta.value = r.content;
          renderMd();
        } catch (e) {
          if (alive()) toast(T('打开失败：') + window.api.errText(e), 'error');
        }
      }
      ta.addEventListener('input', window.ui.debounce(renderMd, 200));
      page.appendChild(div('card', div('card-title', T('Markdown 源文本'),
        btn(T('打开文件'), 'btn-sm btn-secondary', openFile), ' ',
        btn(T('导出 HTML'), 'btn-sm btn-secondary', exportHtml)),
        ta));
      page.appendChild(div('card', div('card-title', T('预览')), view));
      window.PasteDrop.attach(page, {
        toolId: 'markdown-preview', accept: ['md', 'markdown', 'txt'], single: true,
        onFiles(entries) { ta.value = entries[0].text; renderMd(); }
      });
      ta.value = T('# 核核工具箱\n\n**Markdown 实时预览**\n\n- 支持 `代码`\n- 支持表格\n\n| 工具 | 状态 |\n|---|---|\n| 预览 | ✅ |\n\n> 即开即用，无广告\n');
      renderMd();
    }
  });

  /* ---------- 文档对比 ---------- */
  register({ i18n: true,
    id: 'diff-tool', name: '文档对比', nameEn: 'Document Diff', module: 'office', icon: 'git-compare',
    desc: '两个文本/代码文件逐行差异对比，高亮增删', descEn: 'Compare two texts or documents line by line',
    keywords: ['对比', 'diff', '差异'],
    render(page) {
      const ta1 = h('textarea', { class: 'pane-ta mono', placeholder: T('原始文本（或打开文件）…'), style: { minHeight: '140px' } });
      const ta2 = h('textarea', { class: 'pane-ta mono', placeholder: T('修改后文本…'), style: { minHeight: '140px' } });
      const result = div('');
      function openTo(ta) {
        return async () => {
          try {
            const p = await invoke(Channels.CHANNELS.DIALOG.OPEN, { properties: ['openFile'] });
            if (!p || !p[0]) return;
            const r = await invoke(Channels.CHANNELS.FS.READ_TEXT, p[0]);
            /* 页面可能已在“选择文件/读取文件”期间被切换；不要往旧 textarea 写。 */
            if (!ta.isConnected) return;
            ta.value = r.content;
          } catch (e) {
            if (ta.isConnected) toast(T('打开文件失败：') + String((e && e.message) || e), 'error');
          }
        };
      }
      function diff(aLines, bLines) {
        // LCS diff（超过 4000x4000 时截断，避免 O(n*m) 内存爆炸）
        const CAP = 4000;
        if (aLines.length > CAP || bLines.length > CAP) {
          window.ui.toast(T('文件较大，仅对比前 ') + CAP + T(' 行'), 'warn');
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
          h('span', { class: 'tag tag-green' }, T('+ {v0} 行新增', { v0: adds })),
          h('span', { class: 'tag tag-red' }, T('- {v0} 行删除', { v0: dels })),
          btn(T('复制结果'), 'btn-sm btn-secondary', () => copyText(ops.map(([t, l]) => (t === '+' ? '+ ' : t === '-' ? '- ' : '  ') + l).join('\n')))));
        const box = div('term');
        box.style.maxHeight = '460px';
        for (const [type, line] of ops) {
          const lineEl = h('div');
          if (type === '+') { lineEl.style.background = 'rgba(0,180,42,0.15)'; lineEl.textContent = '+ ' + line; }
          else if (type === '-') { lineEl.style.background = 'rgba(245,63,63,0.15)'; lineEl.textContent = '- ' + line; }
          else { lineEl.style.color = 'var(--text-3)'; lineEl.textContent = '  ' + line; }
          box.appendChild(lineEl);
        }
        result.appendChild(box);
      }
      page.appendChild(div('card', div('card-title', T('文本 A'), btn(T('打开文件'), 'btn-sm btn-secondary', openTo(ta1))), ta1));
      page.appendChild(div('card', div('card-title', T('文本 B'), btn(T('打开文件'), 'btn-sm btn-secondary', openTo(ta2))), ta2));
      page.appendChild(div('card', div('card-title', T('差异对比')), div('form-row', btn(T('开始对比'), 'btn-primary', run)), result));
      window.PasteDrop.attach(page, {
        toolId: 'diff-tool',
        accept: ['txt', 'md', 'markdown', 'json', 'csv', 'log', 'js', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'css', 'html', 'xml', 'yaml', 'yml', 'ini', 'conf'],
        multiple: true,
        onFiles(entries) {
          if (entries.length >= 2) { ta1.value = entries[0].text; ta2.value = entries[1].text; }
          else if (!ta1.value) ta1.value = entries[0].text;
          else ta2.value = entries[0].text;
          if (ta1.value && ta2.value) run();
        }
      });
    }
  });
})();
