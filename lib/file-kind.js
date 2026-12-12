/* 文件类型说明表：给「超级拖拽」用的小白话解释。
 *
 * ============ 这个文件只做一件事 ============
 * 扩展名 → 「这是什么、能干什么、推荐哪个软件」。
 * 不读文件内容，不碰 UI，不在主进程里 require electron —— 因此可以在
 * Node 里直接单测，渲染层也能通过 <script> 加载同一份数据，不会出现
 * 「主进程说这是视频、界面说这是图片」的两份真相。
 *
 * ============ 为什么说明要写得这么啰嗦 ============
 * 这个功能面向的是「不知道文件怎么打开」的小白。不能写
 * 「MP4 container / H.264 / AAC」这种词；要写「这是一个视频文件，
 * 可以用播放器观看」。压缩包用「行李箱」类比，PDF 用「排版不会乱」
 * 解释，都是刻意的。
 *
 * ============ 推荐软件只给一个默认 ============
 * 小白最怕选择题。每个类型只有一个 appId；altApps 只用于「更多」里的
 * 备选，不参与默认按钮。默认软件没装时，界面只推荐 appId 这一个。
 *
 * UMD 形态照 lib/drop-route.js：root 作为参数传进来，不直接写 window.X，
 * 避免 tsc 报 Property 'X' does not exist on type 'Window'。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.FileKind = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  'use strict';

  /* 每个类型：
   *   labelZh / labelEn   —— 给按钮和标题用的短名称
   *   descZh / descEn     —— 给小白看的一句话
   *   appId               —— 默认推荐软件（见 lib/app-catalog.js）
   *   altApps             —— 「更多」里的备选，不参与默认按钮
   *   preview             —— image / video / audio / pdf / text / none
   *   icon                —— js/icons.js 里的图标名
   *   risk                —— executable / script / macro / link / null
   */
  const KINDS = {
    video: {
      labelZh: '视频', labelEn: 'Video',
      descZh: '这是一个视频文件，可以用播放器观看，也可以剪辑或转成其他格式。',
      descEn: 'This is a video file. Open it with a player to watch, trim or convert it.',
      appId: 'potplayer', altApps: ['vlc', 'wmp'], preview: 'video', icon: 'film', risk: null,
    },
    image: {
      labelZh: '图片', labelEn: 'Image',
      descZh: '这是一张图片，可以用看图软件打开、放大，也可以转成其他图片格式。',
      descEn: 'This is an image. Open it with an image viewer to zoom or convert it.',
      appId: 'honeyview', altApps: ['photos', 'imageglass'], preview: 'image', icon: 'image', risk: null,
    },
    vector: {
      labelZh: '矢量图', labelEn: 'Vector image',
      descZh: '这是一张矢量图，放大后不会变模糊，常用于图标、标志和插画。',
      descEn: 'This is a vector image. It stays sharp when enlarged; often used for icons and logos.',
      appId: 'edge', altApps: ['honeyview'], preview: 'image', icon: 'image', risk: null,
    },
    audio: {
      labelZh: '音频', labelEn: 'Audio',
      descZh: '这是一个声音文件，可以用播放器听，也可以剪辑或转成其他音频格式。',
      descEn: 'This is an audio file. Open it with a player to listen, trim or convert it.',
      appId: 'potplayer', altApps: ['vlc', 'wmp'], preview: 'audio', icon: 'music', risk: null,
    },
    pdf: {
      labelZh: 'PDF 文档', labelEn: 'PDF document',
      descZh: '这是一个 PDF 文档。它像一张排好版的纸，换台电脑打开也不会乱。',
      descEn: 'This is a PDF document. Its layout stays the same on any computer.',
      appId: 'edge', altApps: ['wps', 'sumatra'], preview: 'pdf', icon: 'file-text', risk: null,
    },
    word: {
      labelZh: 'Word 文档', labelEn: 'Word document',
      descZh: '这是一个 Word 文档，通常是文章、报告或合同，可以阅读和编辑。',
      descEn: 'This is a Word document, usually an article, report or contract. You can read and edit it.',
      appId: 'office-word', altApps: ['wps', 'libreoffice'], preview: 'none', icon: 'file-text', risk: null,
    },
    spreadsheet: {
      labelZh: '表格', labelEn: 'Spreadsheet',
      descZh: '这是一个表格文件，用来记录数据、做计算或统计。',
      descEn: 'This is a spreadsheet for recording data, calculations or statistics.',
      appId: 'office-excel', altApps: ['wps', 'libreoffice'], preview: 'text', icon: 'file-text', risk: null,
    },
    slides: {
      labelZh: '演示文稿', labelEn: 'Presentation',
      descZh: '这是一个演示文稿，通常用来做汇报或讲课。',
      descEn: 'This is a presentation, usually used for reports or teaching.',
      appId: 'office-powerpoint', altApps: ['wps', 'libreoffice'], preview: 'none', icon: 'file-text', risk: null,
    },
    text: {
      labelZh: '文本文件', labelEn: 'Text file',
      descZh: '这是一个纯文本文件，里面是文字，可以用记事本打开。',
      descEn: 'This is a plain text file. Open it with Notepad to read the text.',
      appId: 'notepad', altApps: ['vscode'], preview: 'text', icon: 'file-text', risk: null,
    },
    code: {
      labelZh: '代码/配置文件', labelEn: 'Code/config file',
      descZh: '这是代码或配置文件，通常需要用编辑器查看；不熟悉内容时不要随意运行。',
      descEn: 'This is a code or config file. Open it with an editor; do not run it unless you trust it.',
      appId: 'vscode', altApps: ['notepad'], preview: 'text', icon: 'code', risk: null,
    },
    script: {
      labelZh: '脚本文件', labelEn: 'Script',
      descZh: '这是一个脚本文件，里面是一串会自动执行的命令。直接运行可能改动文件或系统设置，不熟悉时请先用记事本查看。',
      descEn: 'This is a script containing commands that run automatically. Running it may change files or settings; open it in Notepad first if you are unsure.',
      appId: 'notepad', altApps: ['vscode'], preview: 'text', icon: 'code', risk: 'script',
    },
    archive: {
      labelZh: '压缩包', labelEn: 'Archive',
      descZh: '这是一个压缩包，就像一个行李箱，里面装着很多文件。要先解压才能看到里面的东西。',
      descEn: 'This is an archive, like a suitcase holding many files. Extract it before using the files.',
      appId: '7zip', altApps: ['bandizip', '360zip', 'explorer'], preview: 'none', icon: 'box', risk: null,
    },
    executable: {
      labelZh: '程序/安装包', labelEn: 'Program/installer',
      descZh: '这是一个程序或安装包。运行它可能会安装软件或改变电脑设置，请只运行你信任来源的文件。',
      descEn: 'This is a program or installer. Running it may install software or change settings. Only run files you trust.',
      appId: null, altApps: [], preview: 'none', icon: 'alert', risk: 'executable',
    },
    font: {
      labelZh: '字体文件', labelEn: 'Font file',
      descZh: '这是一个字体文件，安装后可以在文档里使用这种字体。',
      descEn: 'This is a font file. Install it to use the font in documents.',
      appId: 'fontview', altApps: [], preview: 'none', icon: 'type', risk: null,
    },
    ebook: {
      labelZh: '电子书', labelEn: 'E-book',
      descZh: '这是一本电子书，可以用阅读器打开；它不等于可以随便打印的纸张。',
      descEn: 'This is an e-book. Open it with a reader; it is not a printable paper document.',
      appId: 'sumatra', altApps: [], preview: 'none', icon: 'file-text', risk: null,
    },
    cad: {
      labelZh: 'CAD 图纸', labelEn: 'CAD drawing',
      descZh: '这是一张 CAD 工程图纸，需要专门的制图软件才能打开和编辑。',
      descEn: 'This is a CAD drawing. It needs CAD software to open and edit.',
      appId: 'dwgtrueview', altApps: [], preview: 'none', icon: 'ruler', risk: null,
    },
    model3d: {
      labelZh: '3D 模型', labelEn: '3D model',
      descZh: '这是一个 3D 模型文件，需要 3D 查看器或建模软件打开。',
      descEn: 'This is a 3D model. Open it with a 3D viewer or modeling software.',
      appId: 'three-d-viewer', altApps: [], preview: 'none', icon: 'box', risk: null,
    },
    disk: {
      labelZh: '磁盘镜像', labelEn: 'Disk image',
      descZh: '这是一个磁盘镜像文件，相当于把一张光盘或硬盘打包成一个文件，可能用来安装系统或挂载查看。',
      descEn: 'This is a disk image, like a CD or disk packed into one file. It may be used for installation or mounting.',
      appId: 'explorer', altApps: [], preview: 'none', icon: 'harddrive', risk: null,
    },
    folder: {
      labelZh: '文件夹', labelEn: 'Folder',
      descZh: '这是一个文件夹，里面可以装很多文件。打开文件夹就能看到里面的内容。',
      descEn: 'This is a folder. Open it to see the files inside.',
      appId: 'explorer', altApps: [], preview: 'none', icon: 'folder', risk: null,
    },
  };

  /* 扩展名 → 类型。只登记常见格式；未登记的统一走 unknown，而不是瞎猜。
   * 这里刻意不引入 mime 库：扩展名足够覆盖桌面场景，也避免多一个依赖。 */
  const EXT_KIND = {
    mp4: 'video', m4v: 'video', mkv: 'video', avi: 'video', mov: 'video',
    wmv: 'video', flv: 'video', webm: 'video', mpg: 'video',
    mpeg: 'video', rmvb: 'video', rm: 'video', '3gp': 'video', ogv: 'video',
    asf: 'video', f4v: 'video', m2ts: 'video', mts: 'video',
    m2v: 'video', vob: 'video', '3g2': 'video',
    png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image',
    bmp: 'image', tif: 'image', tiff: 'image', ico: 'image', psd: 'image',
    raw: 'image', cr2: 'image', cr3: 'image', nef: 'image', arw: 'image',
    dng: 'image', heic: 'image', heif: 'image', avif: 'image', jxl: 'image',
    jfif: 'image', jpe: 'image', dds: 'image', exr: 'image', hdr: 'image', tga: 'image',
    svg: 'vector',
    mp3: 'audio', wav: 'audio', flac: 'audio', aac: 'audio', m4a: 'audio',
    ogg: 'audio', wma: 'audio', opus: 'audio', ape: 'audio', mid: 'audio',
    midi: 'audio', aif: 'audio', aiff: 'audio', amr: 'audio', mka: 'audio',
    ac3: 'audio', dts: 'audio', m4b: 'audio',
    pdf: 'pdf',
    doc: 'word', docx: 'word', odt: 'word', rtf: 'word', wps: 'word',
    /* 带宏的 Office 文档仍然是 Word/Excel/PPT，只是打开前多一道提醒。
     * 不映射的话会落到「未知文件」，小白看到的是最没有用的说明。 */
    docm: 'word', dot: 'word', dotx: 'word', dotm: 'word',
    xls: 'spreadsheet', xlsx: 'spreadsheet', ods: 'spreadsheet', csv: 'spreadsheet',
    xlsm: 'spreadsheet', xlsb: 'spreadsheet', xlt: 'spreadsheet',
    xltx: 'spreadsheet', xltm: 'spreadsheet',
    ppt: 'slides', pptx: 'slides', odp: 'slides',
    pptm: 'slides', pps: 'slides', ppsx: 'slides', ppsm: 'slides',
    pot: 'slides', potx: 'slides', potm: 'slides',
    txt: 'text', log: 'text', md: 'text', markdown: 'text', srt: 'text',
    ass: 'text', vtt: 'text', ini: 'text', cfg: 'text', conf: 'text',
    json: 'code', xml: 'code', yaml: 'code', yml: 'code', toml: 'code',
    html: 'code', htm: 'code', css: 'code', js: 'code', mjs: 'code',
    cjs: 'code', jse: 'code', ts: 'code', jsx: 'code', tsx: 'code', py: 'code',
    pyw: 'code', pyi: 'code', ipynb: 'code',
    java: 'code', c: 'code', cpp: 'code', h: 'code', hpp: 'code',
    go: 'code', rs: 'code', rb: 'code', php: 'code',
    kt: 'code', kts: 'code', swift: 'code', cs: 'code', fs: 'code', fsx: 'code',
    lua: 'code', pl: 'code', pm: 'code', r: 'code', dart: 'code', scala: 'code',
    sc: 'code', clj: 'code', cljs: 'code', edn: 'code', ex: 'code', exs: 'code',
    erl: 'code', hrl: 'code', asm: 'code', s: 'code', m: 'code', mm: 'code',
    gradle: 'code', properties: 'code', proto: 'code', graphql: 'code', gql: 'code',
    scss: 'code', sass: 'code', less: 'code', styl: 'code', coffee: 'code',
    elm: 'code', nim: 'code', zig: 'code', v: 'code', xhtml: 'code',
    bat: 'script', cmd: 'script', ps1: 'script', psm1: 'script',
    psd1: 'script', ps1xml: 'script', bash: 'script', zsh: 'script',
    fish: 'script', ksh: 'script', csh: 'script', command: 'script',
    workflow: 'script', applescript: 'script', scpt: 'script',
    sh: 'script', vbs: 'script', vbe: 'script',
    wsf: 'script', wsh: 'script', hta: 'script', reg: 'script',
    inf: 'script', scf: 'script', msc: 'script',
    sql: 'code', vue: 'code',
    zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive',
    gz: 'archive', tgz: 'archive', bz2: 'archive', xz: 'archive',
    cab: 'archive', lzh: 'archive', iso: 'disk', img: 'disk',
    zst: 'archive', arj: 'archive', ace: 'archive', arc: 'archive',
    cpio: 'archive', rpm: 'archive', deb: 'archive', sit: 'archive', sitx: 'archive',
    vhd: 'disk', vhdx: 'disk', dmg: 'disk', vmdk: 'disk', vdi: 'disk', qcow2: 'disk',
    ttf: 'font', otf: 'font', woff: 'font', woff2: 'font', ttc: 'font', eot: 'font',
    epub: 'ebook', mobi: 'ebook', azw3: 'ebook', azw: 'ebook', fb2: 'ebook',
    djvu: 'ebook', chm: 'ebook', lit: 'ebook',
    dwg: 'cad', dxf: 'cad', dwf: 'cad',
    stl: 'model3d', obj: 'model3d', fbx: 'model3d', '3ds': 'model3d',
    blend: 'model3d', step: 'model3d', stp: 'model3d', gltf: 'model3d',
    glb: 'model3d',
    exe: 'executable', msi: 'executable', msix: 'executable', appx: 'executable',
    scr: 'executable', com: 'executable', jar: 'executable', lnk: 'executable',
    msixbundle: 'executable', appxbundle: 'executable', msp: 'executable',
    msu: 'executable', cpl: 'executable', dll: 'executable', ocx: 'executable',
    sys: 'executable', drv: 'executable', pif: 'executable', gadget: 'executable',
    application: 'executable', 'appref-ms': 'executable', jnlp: 'executable',
    air: 'executable', apk: 'executable',
  };

  /* 宏/脚本类单独抬风险，但不改变「是什么类型」：.docm 仍是 Word 文档，
   * 只是打开前要提醒。 */
  const MACRO_EXT = new Set(['docm', 'xlsm', 'pptm', 'dotm', 'xltm', 'potm']);
  const LINK_EXT = new Set(['url', 'website']);
  /* 这些扩展名看起来是「代码」，但 Windows 常见关联会直接交给解释器执行：
   * 双击 .js 走 Windows Script Host，.py/.pyw 走 Python，.pl/.rb/.php 走
   * 对应解释器。超级拖拽的「系统默认程序」入口不能把它们交给
   * shell.openPath，否则用户点一下「打开」就可能运行文件里的代码。
   * 它们仍保留 code 类型，编辑器和 VSCode/记事本入口照常可用，只是
   * 不允许走系统默认。 */
  const UNSAFE_DEFAULT_EXT = new Set(['js', 'mjs', 'cjs', 'jse', 'py', 'pyw', 'ipynb', 'pl', 'rb', 'php']);

  function extOf(p) {
    const s = String(p == null ? '' : p);
    const base = s.replace(/\\/g, '/').split('/').pop() || '';
    const i = base.lastIndexOf('.');
    if (i <= 0 || i === base.length - 1) return '';
    return base.slice(i + 1).toLowerCase();
  }

  /**
   * 按路径判断类型。
   * @param {string} p
   * @param {{isDir?: boolean}} [opts]
   * @returns {object} 带 id / ext / label / desc / appId / altApps / preview / icon / risk 的普通对象
   */
  function kindOf(p, opts) {
    if (opts && opts.isDir) return Object.assign({ id: 'folder', ext: '' }, KINDS.folder);
    const ext = extOf(p);
    let id = Object.prototype.hasOwnProperty.call(EXT_KIND, ext) ? EXT_KIND[ext] : null;
    let risk = null;
    if (MACRO_EXT.has(ext)) risk = 'macro';
    if (LINK_EXT.has(ext)) { id = 'unknown'; risk = 'link'; }
    if (!id) id = 'unknown';
    const k = KINDS[id] || KINDS.unknown;
    const unsafeDefault = id === 'code' && UNSAFE_DEFAULT_EXT.has(ext);
    return Object.assign({ id, ext, unsafeDefault }, k, { risk: risk || k.risk });
  }

  /** 该路径是否属于「系统默认关联可能直接执行」的代码文件。
   * 与 kindOf 共用同一张扩展名表；isDir 时永远返回 false。 */
  function isUnsafeDefault(p, opts) {
    return !!kindOf(p, opts).unsafeDefault;
  }

  /* 兜底类型要显式写出来，避免 kindOf 返回 undefined 时界面出现空白。 */
  KINDS.unknown = {
    labelZh: '未知文件', labelEn: 'Unknown file',
    descZh: '这个文件没有常见的扩展名，暂时看不出它是做什么的。可以先用文件夹打开看看，或者选择其他应用试试。',
    descEn: 'This file has no common extension, so its purpose is unclear. Open its folder or choose another app to try.',
    appId: null, altApps: [], preview: 'none', icon: 'file', risk: null,
  };

  return {
    KINDS,
    EXT_KIND,
    extOf,
    kindOf,
    isUnsafeDefault,
    isDangerous: (p) => {
      const k = kindOf(p);
      return k.id === 'executable' || !!k.risk;
    },
    allExts: () => Object.keys(EXT_KIND).sort(),
  };
});
