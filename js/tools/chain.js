/* 工具链：把多个文件操作串成一条流水线，一键跑完。
 *
 * ============ 为什么是「操作」而不是「工具」 ============
 * 工具箱里的 106 个工具绝大多数是**带 UI 的页面**：它们要用户选文件、
 * 填参数、点按钮，然后自己 toast。把它们串起来在技术上能做（调用 render
 * 再模拟点击），但那等于把界面当 API 用 —— 界面上任何一次改版都会
 * 悄悄打断所有工具链，而且中间态（进度、弹窗）根本没法统一处理。
 *
 * 所以工具链的原子单位是**可无头执行的操作**：每个操作接收「一批文件路径
 * + 参数」，返回「新的一批路径」。压缩/解压/转码/转换/哈希/重命名都符合
 * 这个模型；"给图片加水印"这种依赖复杂交互的先不进来（见 OPERATIONS 里
 * 每条的说明）。这样：
 *   · 链条是纯数据驱动，能保存、能序列化、能重放；
 *   · 中间产物路径可追踪，失败时能准确报出「第几步、哪个文件」。
 *
 * ============ 失败策略 ============
 * 单步失败**不中断整链**，而是把该文件标记为失败并跳过后续步骤。
 * 理由：用户可能一次拖入 50 张图，第 3 张坏了就丢掉整批 47 张好的，
 * 这不合理。最终报告里按文件列出「在哪一步失败、原因是什么」。
 * 但若**某一步对全部文件都失败**（通常是参数错或环境缺失），
 * 立刻中止并报该步错误 —— 继续跑下去只会产生 50 条同样的错误。
 */
(function () {
  const T = (zh, vars) => (typeof TT === 'function' ? TT('chain', zh, vars) : zh);
  const Channels = window.Channels;
  const { div, h, btn, toast } = window.ui;
  const { invoke } = window.api;
  const { register } = window.Registry;

  /* ============ 操作定义 ============
   * run(ctx) 的 ctx = { files: [路径], params: {…}, onProgress(done, total, label) }
   * 返回 { files: [新路径], note?: '给用户看的一句话' }
   * 抛错 = 这一步失败（由调用方决定是跳过还是中止）。
   */
  /* 【文件级停止信号】
   * 用户的"取消"只有一个来源：离开页面（本页没有单独的停止按钮）。
   * runChain 原来只在**步骤之间**检查 shouldStop —— 单步里逐文件跑的那几个
   * 操作（压缩、解压、哈希、重命名）完全不受影响：拖 50 张图进来、点开始、
   * 立刻切走，后台还会把 50 张全部压完（每张一次读盘 + 编码 + 写盘）。
   * 单个 IPC 操作确实没法中断，但**文件与文件之间**可以。
   * 用这个专用异常把"用户要求停止"和"这一步真失败了"分开：
   * 前者不是错误，不该给任何文件记 failed。 */
  class ChainStopped extends Error {
    constructor() { super(T('已停止')); this.isChainStop = true; }
  }
  function checkStop(ctx) {
    if (ctx && ctx.shouldStop && ctx.shouldStop()) throw new ChainStopped();
  }

  const OPERATIONS = [
    {
      id: 'compress-image',
      name: T('图片压缩'),
      desc: T('按质量重新编码（JPG/PNG/WebP），输出到同目录'),
      params: [{ key: 'quality', label: T('质量 1-100'), type: 'number', value: 80, min: 10, max: 100 }],
      accepts: /\.(jpe?g|png|webp|bmp)$/i,
      async run(ctx) {
        const q = Math.max(10, Math.min(100, Number(ctx.params.quality) || 80)) / 100;
        const out = [];
        for (let i = 0; i < ctx.files.length; i++) {
          const p = ctx.files[i];
          checkStop(ctx);   // 文件之间可停：切页后不再继续压剩下的图
          ctx.onProgress(i, ctx.files.length, T('压缩 ') + baseName(p));
          /* 【图片压缩必须在渲染层做，没有 IPC 通道】
           * 全项目只有 ffmpeg:convert，而它是音视频专用（extMap 里全是
           * mp4/webm/mp3…，opts 里没有 image 概念）。img-compress 工具
           * 自己也是用 canvas.toDataURL(mime, q) 再 fs:write-file-b64 写盘 ——
           * 所以这里照同一条路走，不另造编码逻辑。
           *
           * 格式保持原样（PNG 仍出 PNG、JPG 仍出 JPG）：用户没要求转换格式，
           * 悄悄改格式会让人以为文件被"处理坏了"。 */
          const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p);
          const buf = 'data:image/' + guessMime(p) + ';base64,' + r.b64;
          const img = await loadImg(buf);
          const ext = (p.match(/\.([^.\\/]+)$/) || [])[1] || 'png';
          const mime = /^jpe?g$/i.test(ext) ? 'image/jpeg' : /^webp$/i.test(ext) ? 'image/webp' : 'image/png';
          const [iw, ih] = guardCanvasSize(img, baseName(p));
          const canvas = document.createElement('canvas');
          canvas.width = iw;
          canvas.height = ih;
          const c2d = window.Canvas2d.get(canvas);
          /* JPEG 无 alpha：不铺白底的话透明区会变黑 */
          if (mime === 'image/jpeg') { c2d.fillStyle = '#fff'; c2d.fillRect(0, 0, canvas.width, canvas.height); }
          c2d.drawImage(img, 0, 0);
          const du = canvas.toDataURL(mime, q);
          /* 【扩展名必须跟着真实编码走】bmp 没有 canvas 编码器，上面按 PNG 编码，
           * 若仍保留 .bmp 后缀就得到"内容是 PNG、名字是 BMP"的说谎文件
           * （与 img-watermark 修过的同一类缺陷）。bmp → .png，其余保持原样。 */
          const outExt = /^bmp$/i.test(ext) ? '.png' : (p.match(/(\.[^.\\/]+)$/) || ['.png'])[0];
          const outPath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, p.replace(/(\.[^.\\/]+)$/, '-min' + outExt));
          await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, du.split(',')[1]);
          out.push(outPath);
        }
        ctx.onProgress(ctx.files.length, ctx.files.length, T('完成'));
        return { files: out, note: out.length + T(' 个图片已压缩（质量 ') + Math.round(q * 100) + '）' };
      },
    },
    {
      id: 'zip',
      name: T('打包 ZIP'),
      desc: T('把这一批文件打成一个 ZIP'),
      params: [{ key: 'name', label: T('包名（留空自动）'), type: 'text', value: '' }],
      async run(ctx) {
        const first = ctx.files[0];
        const dir = first ? window.PathText.dirname(first) : '';
        const name = String(ctx.params.name || '').trim() || 'bundle';
        /* 【包名只是名字，不能当路径用】这个输入框叫「包名」，但值被直接拼进
         * `dir + '/' + name + '.zip'`：填 `..\..\dcim\2024` 就会把压缩包写到
         * 源目录之外（用户本意多半只是想要个带层级的名字）。
         * 把路径分隔符与 Windows 非法字符统一换成下划线，语义仍是他填的那串字。 */
        const safeName = name.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+$/, '_') || 'bundle';
        /* 【签名是位置参数，不是对象】zip:compress(paths, outZip)。
         * 传对象会静默拼出错误的归档内容（参数错位），所以这里逐个对齐。 */
        const outZip = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, dir + '/' + safeName + '.zip');
        await invoke(Channels.CHANNELS.ZIP.COMPRESS, ctx.files, outZip);
        return { files: [outZip], note: ctx.files.length + T(' 个文件已打包') };
      },
    },
    {
      id: 'unzip',
      name: T('解压'),
      desc: T('把这一批压缩包解到同目录'),
      async run(ctx) {
        const out = [];
        for (let i = 0; i < ctx.files.length; i++) {
          const p = ctx.files[i];
          checkStop(ctx);   // 文件之间可停：切页后不再继续解剩下的包
          ctx.onProgress(i, ctx.files.length, T('解压 ') + baseName(p));
          /* 签名 zip:extract(zipPath, outDir) —— 同样两个位置参数 */
          const outDir = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, p.replace(/\.[^.\\/]+$/, ''));
          await invoke(Channels.CHANNELS.ZIP.EXTRACT, p, outDir);
          out.push(outDir);
        }
        return { files: out, note: out.length + T(' 个包已解压') };
      },
    },
    {
      id: 'hash',
      name: T('计算哈希'),
      desc: T('对每个文件算 SHA-256（结果写进报告）'),
      async run(ctx) {
        /* 签名 fs:hash-file-multi(path, algos) 是**单文件**版，
         * 不是一批。所以逐个调（哈希本身很快，串行足够）。 */
        const extras = [];
        let done = 0;
        for (const p of ctx.files) {
          let line = '';
          /* 必须放在 try **外**：ChainStopped 是用来穿透整步的，
           * 落进下面那个"单个文件读不了不影响整批"的 catch 就被吞掉了。 */
          checkStop(ctx);   // 文件之间可停
          try {
            const r = await invoke(Channels.CHANNELS.FS.HASH_FILE_MULTI, p, ['sha256']);
            /* 【返回形状是 { hex: { sha256: … }, size }】旧实现读 r.sha256 / r[0].sha256
             * 两条路都是 undefined —— 哈希其实算出来了，却一条都进不了报告，
             * 用户只看到一句空泛的"哈希完成"。与 hash.js 工具同一取法。 */
            const hex = (r && r.hex && r.hex.sha256) || '';
            /* 【必须按文件对齐】extras[i] 对应 ctx.files[i]，失败留空串而不是
             * 跳过 —— 跳过会让后面所有文件的哈希错位挂到别人名下。 */
            if (hex) { line = baseName(p) + '  ' + hex; done++; }
          } catch (e) { /* 单个文件读不了不影响整批 */ }
          extras.push(line);
        }
        return {
          files: ctx.files.slice(),
          note: done ? T('已算 ') + done + T(' 个 SHA-256') : T('哈希完成'),
          extras,
        };
      },
    },
    {
      id: 'rename-seq',
      name: T('批量重命名'),
      desc: T('按 前缀-序号 重命名（保留扩展名）'),
      params: [
        { key: 'prefix', label: T('前缀'), type: 'text', value: 'file' },
        { key: 'start', label: T('起始序号'), type: 'number', value: 1, min: 0 },
      ],
      async run(ctx) {
        const prefix = String(ctx.params.prefix || 'file');
        /* 【起始序号 0 是合法值】参数 min=0；旧写法 `Number(...) || 1`
         * 会把用户填的 0 改成 1，生成 file-001 而不是 file-000。 */
        const startRaw = Number(ctx.params.start);
        let n = Number.isFinite(startRaw) && String(ctx.params.start == null ? '' : ctx.params.start).trim() !== ''
          ? Math.max(0, Math.round(startRaw)) : 1;
        const out = [];
        for (const p of ctx.files) {
          checkStop(ctx);   // 文件之间可停：切页后不再继续改剩下的名字
          const ext = (p.match(/\.[^.\\/]+$/) || [''])[0];
          const dir = window.PathText.dirname(p);
          const target = dir + '/' + prefix + '-' + String(n).padStart(3, '0') + ext;
          const uniq = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, target);
          await invoke(Channels.CHANNELS.FS.RENAME, p, uniq);
          out.push(uniq);
          n++;
        }
        return { files: out, note: out.length + T(' 个文件已重命名') };
      },
    },
    {
      id: 'to-pdf',
      name: T('图片转 PDF'),
      desc: T('把这一批图片合成一个 PDF（pdf-lib 本地，webp/bmp 先转 PNG）'),
      async run(ctx) {
        const imgs = ctx.files.filter((p) => /\.(jpe?g|png|webp|bmp)$/i.test(p));
        if (!imgs.length) throw new Error(T('这一批里没有图片'));
        /* 【必须用 pdf-lib 本地合并，不能走 OFFICE.CONVERT】
         * 旧实现调 office:convert(target:'pdf')：① 它依赖 LibreOffice/Office，
         * 没装就整步失败，而图片合 PDF 本可以纯本地完成；② 它是**逐文件**转换，
         * N 张图产出 N 份独立 PDF，旧代码只取第一个 ok 结果往下传，
         * 却报告"N 张图片已合成 PDF" —— 其余 N-1 张静默丢失。
         * 现在与 img2pdf 工具同一条链路：embedJpg/embedPng 逐张成页，
         * 一份文档装下全部图片。pdf-lib 只认 jpg/png，webp/bmp 先经 canvas 转 PNG。 */
        /* pdf-lib 不再随首屏同步加载；真正要合 PDF 时才拉。 */
        try { await window.Vendor.ensure('pdf-lib'); } catch (e) { throw new Error(T('pdf-lib 加载失败：') + window.api.errText(e)); }
        const PDFLib = window.PDFLib;
        if (!PDFLib) throw new Error(T('pdf-lib 未加载'));
        const doc = await PDFLib.PDFDocument.create();
        for (let i = 0; i < imgs.length; i++) {
          const p = imgs[i];
          ctx.onProgress(i, imgs.length, T('合页 ') + baseName(p));
          const r = await invoke(Channels.CHANNELS.FS.READ_FILE_B64, p);
          const ext = (p.match(/\.([^.\\/]+)$/) || [])[1].toLowerCase();
          let bytes;
          if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') {
            bytes = Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0));
          } else {
            const img = await loadImg('data:image/' + guessMime(p) + ';base64,' + r.b64);
            const [cw, ch] = guardCanvasSize(img, baseName(p));
            const canvas = document.createElement('canvas');
            canvas.width = cw;
            canvas.height = ch;
            window.Canvas2d.get(canvas).drawImage(img, 0, 0);
            bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), (c) => c.charCodeAt(0));
          }
          const emb = (ext === 'jpg' || ext === 'jpeg') ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
          const page = doc.addPage([emb.width, emb.height]);
          page.drawImage(emb, { x: 0, y: 0, width: emb.width, height: emb.height });
        }
        const outBytes = await doc.save();
        const dir = window.PathText.dirname(imgs[0]);
        const outPath = await invoke(Channels.CHANNELS.FS.UNIQUE_PATH, dir + '/chain-images.pdf');
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < outBytes.length; i += chunk) bin += String.fromCharCode.apply(null, outBytes.subarray(i, i + chunk));
        await invoke(Channels.CHANNELS.FS.WRITE_FILE_B64, outPath, btoa(bin));
        ctx.onProgress(imgs.length, imgs.length, T('完成'));
        return { files: [outPath], note: imgs.length + T(' 张图片已合成一个 PDF') };
      },
    },
  ];

  const OP_BY_ID = new Map(OPERATIONS.map((o) => [o.id, o]));

  function baseName(p) { return String(p || '').replace(/^.*[\\/]/, ''); }

  /* 【画布尺寸闸门】工具链里的「图片压缩」和「图片合 PDF」都会把整张图
   * 放进 canvas。图片压缩页早就按 32767 / 2.68 亿像素挡过一次，这里如果
   * 不挡，同一张超大图走工具链仍会把渲染进程撑爆（窗口白屏）。
   * 只做尺寸判断，不改任何编码逻辑；返回夹到至少 1 的宽高。 */
  function guardCanvasSize(img, label) {
    const iw = Math.max(1, img.naturalWidth || 1);
    const ih = Math.max(1, img.naturalHeight || 1);
    if (iw > 32767 || ih > 32767 || iw * ih > 268435456) {
      throw new Error(T('图片 {v0} 尺寸 {v1}×{v2} 过大（单边上限 32767，面积上限 2.68 亿像素）', { v0: label, v1: iw, v2: ih }));
    }
    return [iw, ih];
  }

  /* 从扩展名推 MIME。只在 read-file-b64 → <img> 这一步用得上：
   * 浏览器按 data URL 的 mime 决定解码器，猜错就解码失败。
   * 猜不出时给 png —— 它是唯一对"任意字节"最宽容的候选。 */
  function guessMime(p) {
    const ext = (String(p).match(/\.([^.\\/]+)$/) || [])[1] || '';
    const m = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', bmp: 'bmp', gif: 'gif' };
    return m[ext.toLowerCase()] || 'png';
  }

  /* 把 data URL 载成 <img>。用 Promise 包一层是因为 onload/onerror
   * 必须同时挂 —— 只挂 onload 的话坏图会让链条永远挂在这一步。 */
  function loadImg(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(T('图片无法解码')));
      img.src = src;
    });
  }

  /* ============ 存储 ============
   * 链条存在 store 里（settings.chains），与其它偏好同一套机制：
   * 它有容量上限、有损坏容错，不需要另建一套持久化。 */
  const STORE_KEY = 'settings.chains';
  /* 写盘串行化：改名输入框每次击键都会触发保存，并发 IPC 完成顺序
   * 不保证与触发顺序一致，旧快照晚落盘会把新名字/新步骤盖回去。 */
  let saveQueue = Promise.resolve(true);

  async function loadChains() {
    try {
      const v = await invoke(Channels.CHANNELS.STORE.GET, STORE_KEY, []);
      return Array.isArray(v) ? v : [];
    } catch (e) { return []; }
  }
  async function saveChains(list) {
    let snapshot;
    try { snapshot = JSON.parse(JSON.stringify(list)); } catch (e) { snapshot = list; }
    const run = saveQueue.then(async () => {
      try { await invoke(Channels.CHANNELS.STORE.SET, STORE_KEY, snapshot); return true; }
      catch (e) { toast(T('保存工具链失败：') + window.api.errText(e), 'error'); return false; }
    });
    saveQueue = run.catch(() => false);
    return run;
  }

  /* ============ 执行引擎 ============
   * 返回逐文件的执行报告，供 UI 展示。
   * 【为什么按文件记状态而不是只记步骤】用户最关心「我这个文件到底成了没成」，
   * 而不是「第 2 步整体成功」。所以每个文件带一条状态链。 */
  async function runChain(chain, files, onProgress, shouldStop) {
    const steps = (chain.steps || []).map((id) => OP_BY_ID.get(id)).filter(Boolean);
    if (!steps.length) throw new Error(T('这条工具链没有可用步骤'));
    /* 每个文件维护自己的当前路径与失败信息 */
    let state = files.map((p) => ({ orig: p, cur: p, failed: null, doneSteps: 0 }));
    let cur = state.map((s) => s.cur);

    for (let si = 0; si < steps.length; si++) {
      /* 页面已经离开（或用户放弃这一轮）时，不再启动下一步。
       * 当前正在执行的这一步无法中断（IPC 操作没有取消通道），
       * 但它完成后不会再拿产出继续改下一批文件。 */
      if (shouldStop && shouldStop()) {
        return { state, outputs: cur, canceled: true };
      }
      const op = steps[si];
      /* 只把上一轮还活着、且未被合并进别的产物的文件投进去。
       * 【merged 必须排除】zip 这类 N→1 的步骤之后，被合并文件的 cur
       * 仍是它自己的旧路径；不排除的话，下一步（如解压）收到的又是
       * 原始 N 个文件而不是那个 zip —— 链条从这一步起整个跑偏。 */
      const alive = state.filter((s) => !s.failed && !s.merged);
      if (!alive.length) break;
      const inputs = alive.map((s) => s.cur);
      onProgress && onProgress({ step: si + 1, totalSteps: steps.length, label: op.name, files: inputs.length });

      let res;
      try {
        res = await op.run({
          files: inputs,
          params: chain.params && chain.params[op.id] ? chain.params[op.id] : {},
          /* 逐文件操作在文件之间检查它（见 ChainStopped 的说明）。 */
          shouldStop,
          onProgress: (d, t2, label) => onProgress && onProgress({
            step: si + 1, totalSteps: steps.length, label: label || op.name, subDone: d, subTotal: t2,
          }),
        });
      } catch (e) {
        /* 【用户要求停止 ≠ 这一步失败】ChainStopped 由逐文件循环抛出，
         * 表示"剩下的文件不再处理"。不能给存活文件记 failed ——
         * 那会在报告里变成「压缩图片：已停止」，像是文件坏了。 */
        if (e && e.isChainStop) {
          return { state, outputs: cur, canceled: true, stoppedAt: op.name };
        }
        /* 整步失败：给所有存活文件记上同一条原因 */
        alive.forEach((s) => { s.failed = op.name + '：' + (window.api.errText(e)); });
        /* 若这是第一步，说明参数或环境就不对，直接抛出更清楚 */
        if (si === 0) throw e;
        break;
      }

      /* 把返回的新路径按顺序对回文件。操作可能改变数量（如 ZIP 把多个
       * 文件收成一个），此时只能把结果记到第一个文件上，其余标记为"已合并"。 */
      const outFiles = (res && res.files) || inputs;
      if (!outFiles.length) {
        /* 空产出不是"合并"，是这一步什么都没做成 —— 如实记失败，
         * 否则 cur 会被赋成 undefined，下一步拿着 undefined 去读盘。 */
        alive.forEach((s) => { s.failed = op.name + T('：没有产出文件'); });
        break;
      }
      if (outFiles.length === inputs.length) {
        alive.forEach((s, i) => { s.cur = outFiles[i]; s.doneSteps++; });
      } else {
        alive.forEach((s, i) => {
          if (i === 0) { s.cur = outFiles[0]; s.doneSteps++; }
          else { s.doneSteps++; s.merged = true; s.mergedInto = outFiles[0]; }
        });
      }
      cur = state.filter((s) => !s.failed && !s.merged).map((s) => s.cur);
      /* 【把操作附带的明细挂到对应文件上】哈希这类操作算出的 sha256 原本
       * 只用来拼一句 note，报告里看不到任何值。extras 与 inputs 同序，
       * 只在数量一致时对齐（ZIP 那种一对多合并的操作没有逐文件明细）。 */
      if (res && Array.isArray(res.extras) && res.extras.length === inputs.length) {
        alive.forEach((s, i) => {
          if (res.extras[i]) s.extras = (s.extras || []).concat(res.extras[i]);
        });
      }
      if (res && res.note) onProgress && onProgress({
        step: si + 1, totalSteps: steps.length, label: res.note,
      });
    }
    return { state, outputs: cur };
  }

  window.ChainEngine = { OPERATIONS, OP_BY_ID, loadChains, saveChains, runChain };

  /* ============ 工具页 ============ */
  register({ i18n: true,
    id: 'tool-chain', name: '工具链', nameEn: 'Tool Chain', module: 'dev', icon: 'link',
    desc: '把多个文件操作串成流水线，一键批量跑完并出报告',
    descEn: 'Chain file operations into a pipeline and run them in one click',
    keywords: ['工具链', 'chain', '流水线', 'pipeline', '批处理', '批量', 'batch', '编排'],
    render(page) {
      let chains = [];
      let selected = -1;      // 当前编辑的链条下标
      let files = [];         // 待处理文件
      let running = false;
      /* 【per-run 序号】工具链是多步骤批量处理（可能几分钟），切页后
       * 不应继续写文件，也不应 toast 到新页面。 */
      let chainRunSeq = 0;
      let loadSeq = 0, initDone = null;
      /* 【离开页面只清进度行，不动 running】
       * run() 的 finally 一定会跑（返回/异常/序号过期都走它），所以 running
       * 与按钮本来就会被复位 —— 这里再置一次反而危险：runChain 还在后台写文件，
       * running 被提前放开，用户切回页面再点「开始执行」就会叠上第二趟，
       * 两趟同时改同一批文件。只清掉给用户看的进度行。 */
      /* 【页面生命周期】交给 lib/page-lifecycle 统一调度。
       * 模块没加载时退回下面的原始注册，行为与迁移前完全一致。 */
      const lcchain = window.PageLifecycle
        ? window.PageLifecycle.create('chain', {
          onLeave() {
          try { progressLine.textContent = ''; } catch (e) {}
      
          },
        })
        : null;
      if (lcchain) {
        window.App.onCleanup(() => lcchain.leave());
        if (typeof window.App.onEnter === 'function') window.App.onEnter(() => lcchain.enter());
      } else {
        /* 退回原实现 */
        window.App.onCleanup(() => {
        chainRunSeq++;
        try { progressLine.textContent = ''; } catch (e) {}
      })
      };

      const picker = window.ui.filePicker({
        text: T('拖入文件，或点击选择（这一步的输入）'),
        emptyText: T('还没有选择文件'),
        onChange: (items) => { files = items.map((x) => x.path); paintFileCount(); },
      });

      const listBox = div('chain-list');
      const editorBox = div('');
      const fileCount = div('field-hint', '');
      const reportBox = div('');

      function paintFileCount() {
        fileCount.textContent = files.length ? T('共 ') + files.length + T(' 个文件待处理') : T('还没有选择文件');
      }

      async function reload(keepSel) {
        const my = ++loadSeq;
        const loaded = await loadChains();
        if (my !== loadSeq) return;
        chains = loaded;
        if (keepSel != null && keepSel < chains.length) selected = keepSel;
        else if (selected >= chains.length) selected = chains.length - 1;
        paintList();
        paintEditor();
      }

      function paintList() {
        listBox.innerHTML = '';
        if (!chains.length) {
          listBox.appendChild(div('field-hint', T('还没有工具链。点下面的「新建」开始。')));
          return;
        }
        chains.forEach((c, i) => {
          const row = div('chain-row' + (i === selected ? ' active' : ''));
          row.appendChild(div('chain-name', c.name || (T('工具链 ') + (i + 1))));
          row.appendChild(div('chain-steps', (c.steps || []).map((id) => (OP_BY_ID.get(id) || {}).name || id).join(' → ')));
          /* 点行选中；右侧单独一个删除按钮（避免"点一下删一条"的误操作） */
          window.ui.makeButtonLike(row, T('选择工具链 ') + (c.name || i + 1));
          row.addEventListener('click', () => { selected = i; paintList(); paintEditor(); });
          const del = btn(T('删除'), 'btn-sm btn-text', async (e) => {
            e.stopPropagation();
            chains.splice(i, 1);
            const ok = await saveChains(chains);
            if (!ok) { await reload(); return; }
            if (selected >= chains.length) selected = chains.length - 1;
            paintList(); paintEditor();
          });
          row.appendChild(del);
          listBox.appendChild(row);
        });
      }

      function paintEditor() {
        editorBox.innerHTML = '';
        /* 没有选中链条时给一条空白编辑态：用户点「新建」之后才有 selected */
        if (selected < 0 || !chains[selected]) {
          editorBox.appendChild(div('field-hint', T('选一条工具链来编辑，或点「新建」。')));
          return;
        }
        const chain = chains[selected];
        const nameInput = h('input', { class: 'input input-sm', value: chain.name || '', style: { width: '220px' } });
        /* 改名也要落盘：只改内存对象的话，用户改完名直接去执行（不碰步骤），
         * 重进页面名字就回退了 —— 与步骤编辑同一套保存口径。 */
        nameInput.addEventListener('input', () => { chain.name = nameInput.value; saveChains(chains); paintList(); });

        editorBox.appendChild(div('form-row',
          h('span', { class: 'form-label' }, T('名称')), nameInput));

        /* 步骤列表：可上下移动、可删除 */
        const stepBox = div('');
        (chain.steps || []).forEach((id, i) => {
          const op = OP_BY_ID.get(id);
          const row = div('chain-step');
          row.appendChild(div('chain-step-idx', String(i + 1)));
          row.appendChild(div('chain-step-name', op ? op.name : id + T('（未知操作）')));
          if (op) row.appendChild(div('chain-step-desc', op.desc));
          const up = btn('↑', 'btn-sm btn-text', () => {
            if (i === 0) return;
            const a = chain.steps;
            [a[i - 1], a[i]] = [a[i], a[i - 1]];
            saveChains(chains); paintEditor(); paintList();
          });
          const down = btn('↓', 'btn-sm btn-text', () => {
            if (i === chain.steps.length - 1) return;
            const a = chain.steps;
            [a[i + 1], a[i]] = [a[i], a[i + 1]];
            saveChains(chains); paintEditor(); paintList();
          });
          const del = btn('×', 'btn-sm btn-text', () => {
            chain.steps.splice(i, 1);
            saveChains(chains); paintEditor(); paintList();
          });
          row.appendChild(div('chain-step-ops', up, down, del));
          stepBox.appendChild(row);
        });
        editorBox.appendChild(stepBox);

        /* 加步骤：下拉选操作 + 「添加」 */
        const sel = h('select', { class: 'select input-sm' },
          ...OPERATIONS.map((o) => h('option', { value: o.id }, o.name + ' — ' + o.desc)));
        const addBtn = btn(T('添加这一步'), 'btn-sm btn-secondary', () => {
          chain.steps = chain.steps || [];
          chain.steps.push(sel.value);
          saveChains(chains); paintEditor(); paintList();
        });
        editorBox.appendChild(div('form-row', sel, addBtn));

        /* 参数编辑：只显示这条链里实际出现的操作的参数 */
        const used = [...new Set(chain.steps || [])].map((id) => OP_BY_ID.get(id)).filter(Boolean)
          .filter((op) => op.params && op.params.length);
        if (used.length) {
          chain.params = chain.params || {};
          editorBox.appendChild(div('card-title', T('参数')));
          used.forEach((op) => {
            chain.params[op.id] = chain.params[op.id] || {};
            op.params.forEach((pdef) => {
              const cur = chain.params[op.id][pdef.key] != null ? chain.params[op.id][pdef.key] : pdef.value;
              const inp = h('input', {
                class: 'input input-sm',
                type: pdef.type === 'number' ? 'number' : 'text',
                value: String(cur == null ? '' : cur),
                style: { width: '120px' },
              });
              if (pdef.min != null) inp.min = String(pdef.min);
              if (pdef.max != null) inp.max = String(pdef.max);
              inp.addEventListener('input', () => {
                chain.params[op.id][pdef.key] = pdef.type === 'number' ? Number(inp.value) : inp.value;
                saveChains(chains);
              });
              editorBox.appendChild(div('form-row',
                h('span', { class: 'form-label' }, op.name + ' · ' + pdef.label), inp));
            });
          });
        }
      }

      /* ---- 执行 ---- */
      const progressLine = div('field-hint', '');
      const runBtn = btn(T('开始执行'), 'btn-primary', async () => {
        if (running) return;
        if (selected < 0 || !chains[selected]) return toast(T('先选一条工具链'), 'warn');
        if (!files.length) return toast(T('先选择要处理的文件'), 'warn');
        const chain = chains[selected];
        if (!(chain.steps || []).length) return toast(T('这条工具链还没有步骤'), 'warn');
        running = true;
        const runToken = ++chainRunSeq;
        const activeRun = lcchain ? lcchain.beginRun() : null;
        const isRunStale = () => (activeRun ? activeRun.stale() : (runToken !== chainRunSeq));
        runBtn.disabled = true;
        reportBox.innerHTML = '';
        try {
          const t0 = Date.now();
          const rep = await runChain(chain, files.slice(), (p) => {
            /* 旧轮的 onProgress 仍可能在切页后触发；不再把“第 X 步”
             * 写回复用回来的页面（cleanup 已经清过一次进度行）。 */
            if (isRunStale()) return;
            const sub = p.subTotal ? '（' + p.subDone + '/' + p.subTotal + '）' : '';
            progressLine.textContent = T('第 ') + p.step + '/' + p.totalSteps + T(' 步：') + p.label + sub;
          }, isRunStale);
          if (isRunStale()) return;   // 页面已离开，结果不写回
          const secs = ((Date.now() - t0) / 1000).toFixed(1);
          const okCount = rep.state.filter((s) => !s.failed).length;
          progressLine.textContent = T('完成：') + okCount + '/' + rep.state.length + T(' 个文件成功，耗时 ') + secs + T(' 秒');
          /* 逐文件报告：成功的给最终路径，失败的给「哪一步 + 原因」 */
          rep.state.forEach((s) => {
            const row = div('chain-report-row' + (s.failed ? ' bad' : ''));
            row.appendChild(div('chain-report-name', baseName(s.orig)));
            if (s.failed) row.appendChild(div('chain-report-err', '✗ ' + s.failed));
            else if (s.mergedInto) row.appendChild(div('chain-report-ok', T('✓ 已并入 ') + baseName(s.mergedInto)));
            else row.appendChild(div('chain-report-ok', '✓ ' + s.cur));
            /* 附带明细（目前是哈希值）：一行一条，等宽字体便于比对/复制 */
            if (s.extras && s.extras.length) {
              for (const line of s.extras) {
                row.appendChild(div('chain-report-ok mono',
                  { style: { fontSize: '11px', paddingLeft: '8px', userSelect: 'text' } }, line));
              }
            }
            reportBox.appendChild(row);
          });
          toast(okCount === rep.state.length ? T('工具链执行完成') : T('完成，但有条目失败'), okCount === rep.state.length ? 'success' : 'warn');
        } catch (e) {
          if (isRunStale()) return;
          progressLine.textContent = '';
          toast(T('执行失败：') + window.api.errText(e), 'error');
        } finally {
          running = false;
          runBtn.disabled = false;
        }
      });

      const newBtn = btn(T('新建'), 'btn-sm btn-secondary', async () => {
        /* 等首次读盘结束再新建：否则读盘结果回来会直接把刚建的链条覆盖掉。 */
        if (initDone) await initDone;
        chains.push({ name: T('工具链 ') + (chains.length + 1), steps: [], params: {} });
        selected = chains.length - 1;
        const ok = await saveChains(chains);
        if (!ok) { await reload(); return; }
        paintList(); paintEditor();
      });

      page.appendChild(div('card', div('card-title', T('工具链')),
        div('form-row', newBtn, h('span', { class: 'field-hint' }, T('一条链 = 若干操作按顺序跑，上一步的输出作为下一步的输入'))),
        listBox));
      page.appendChild(div('card', div('card-title', T('编辑')), editorBox));
      page.appendChild(div('card', div('card-title', T('待处理文件')), picker.el, fileCount));
      page.appendChild(div('card', div('card-title', T('执行')), div('form-row', runBtn, progressLine), reportBox));

      initDone = reload();
    },
  });
})();
