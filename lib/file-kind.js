'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["FileKind"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.EXT_KIND = exports.KINDS = void 0;
  exports.extOf = extOf;
  exports.kindOf = kindOf;
  exports.isUnsafeDefault = isUnsafeDefault;
  exports.isDangerous = isDangerous;
  exports.allExts = allExts;
  exports.KINDS = {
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
      'qqmusic-audio': {
          labelZh: 'QQ 音乐加密音频', labelEn: 'QQ Music encrypted audio',
          descZh: '这是 QQ 音乐的加密音频（如 qmcflac、qmcogg、mflac、mgg、tkm 等）。它需要 QQ 音乐客户端并登录对应账号才能播放，不能直接当普通 MP3/FLAC 打开；本工具不做解密。',
          descEn: 'This is QQ Music encrypted audio (qmcflac, qmcogg, mflac, mgg, tkm and similar). It plays only in QQ Music with the matching account; this tool does not decrypt it.',
          appId: 'qqmusic', altApps: [], preview: 'none', icon: 'lock', risk: null,
      },
      'netease-audio': {
          labelZh: '网易云音乐加密音频', labelEn: 'NetEase Cloud Music encrypted audio',
          descZh: '这是网易云音乐的加密音频（如 ncm、uc 等）。它需要网易云音乐客户端并登录对应账号才能播放，重命名成 mp3 也打不开；本工具不做解密。',
          descEn: 'This is NetEase Cloud Music encrypted audio (ncm, uc and similar). It requires the NetEase Cloud Music app with the matching account; this tool does not decrypt it.',
          appId: 'netease-music', altApps: [], preview: 'none', icon: 'lock', risk: null,
      },
      'kugou-audio': {
          labelZh: '酷狗音乐加密音频', labelEn: 'Kugou Music encrypted audio',
          descZh: '这是酷狗音乐的加密音频（如 kgm、kgma、kgg、vpr 等）。它需要酷狗音乐客户端并登录对应账号才能播放，本工具不做解密。',
          descEn: 'This is Kugou Music encrypted audio (kgm, kgma, kgg, vpr and similar). It requires the Kugou Music app with the matching account; this tool does not decrypt it.',
          appId: 'kugou-music', altApps: [], preview: 'none', icon: 'lock', risk: null,
      },
      'kuwo-audio': {
          labelZh: '酷我音乐加密音频', labelEn: 'Kuwo Music encrypted audio',
          descZh: '这是酷我音乐的加密音频（kwm）。它需要酷我音乐客户端并登录对应账号才能播放，本工具不做解密。',
          descEn: 'This is Kuwo Music encrypted audio (kwm). It requires the Kuwo Music app with the matching account; this tool does not decrypt it.',
          appId: 'kuwo-music', altApps: [], preview: 'none', icon: 'lock', risk: null,
      },
      'protected-audio': {
          labelZh: '版权保护音频', labelEn: 'Protected audio',
          descZh: '这是受版权保护的音频（如 Apple Music 的 m4p、Audible 的 aa/aax，或其它平台的 mg3d、x2m、x3m 等加密格式）。需要在对应授权客户端或播放器里打开，本工具不做解密。',
          descEn: 'This is protected audio (such as Apple Music m4p, Audible aa/aax, or platform formats like mg3d, x2m, x3m). Open it in the matching authorized app; this tool does not decrypt it.',
          appId: null, altApps: [], preview: 'none', icon: 'lock', risk: null,
      },
      'protected-video': {
          labelZh: '加密视频', labelEn: 'Encrypted video',
          descZh: '这是视频平台下载的加密视频（如腾讯视频 qlv、爱奇艺 qsv、优酷 kux、QQ 音乐 mmp4 等）。通常只能在对应客户端里播放，本工具不做解密。',
          descEn: 'This is an encrypted video from a streaming client (Tencent Video qlv, iQIYI qsv, Youku kux, QQ Music mmp4 and similar). It usually plays only in its own client; this tool does not decrypt it.',
          appId: null, altApps: [], preview: 'none', icon: 'lock', risk: null,
      },
      playlist: {
          labelZh: '播放列表', labelEn: 'Playlist',
          descZh: '这是一个播放列表（如 m3u、m3u8、pls、cue）。它记录播放顺序和曲目位置，本身通常不含音频，可以用播放器打开。',
          descEn: 'This is a playlist (m3u, m3u8, pls, cue). It lists playback order and track locations rather than containing the audio itself; open it with a player.',
          appId: 'potplayer', altApps: ['vlc', 'wmp'], preview: 'text', icon: 'list', risk: null,
      },
      subtitle: {
          labelZh: '字幕文件', labelEn: 'Subtitle',
          descZh: '这是视频字幕文件，可以用记事本修改时间轴和文字；播放视频时也可以把它和视频放在一起加载。',
          descEn: 'This is a subtitle file. Edit its timing and text in Notepad, or load it alongside a video in a player.',
          appId: 'notepad', altApps: ['vscode'], preview: 'text', icon: 'message', risk: null,
      },
      pdf: {
          labelZh: 'PDF 文档', labelEn: 'PDF document',
          descZh: '这是一个 PDF 文档。它像一张排好版的纸，换台电脑打开也不会乱。',
          descEn: 'This is a PDF document. Its layout stays the same on every computer.',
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
      'design-file': {
          labelZh: '设计源文件', labelEn: 'Design source file',
          descZh: '这是设计或排版软件的源文件（如 AI、EPS、Sketch、Figma、InDesign、Publisher 等），需要对应的设计软件打开，不能当普通图片看。',
          descEn: 'This is a design source file (AI, EPS, Sketch, Figma, InDesign, Publisher and similar). Open it in the matching design app; it is not a plain image.',
          appId: null, altApps: [], preview: 'none', icon: 'palette', risk: null,
      },
      diagram: {
          labelZh: '图表/思维导图', labelEn: 'Diagram / mind map',
          descZh: '这是流程图、思维导图或项目管理图表文件，需要对应的图表软件打开。',
          descEn: 'This is a diagram, mind map or project chart. Open it in the matching diagram app.',
          appId: null, altApps: [], preview: 'none', icon: 'layout', risk: null,
      },
      data: {
          labelZh: '数据/科研文件', labelEn: 'Data / scientific file',
          descZh: '这是数据库、数据集或科研文件，通常需要专业软件或对应工具打开，不是普通文本，不要直接用记事本编辑。',
          descEn: 'This is a database, dataset or scientific file. Open it with a suitable tool rather than editing it as plain text.',
          appId: null, altApps: [], preview: 'none', icon: 'table', risk: null,
      },
      torrent: {
          labelZh: 'BT 种子文件', labelEn: 'Torrent file',
          descZh: '这是一个 BT 种子文件，里面记录下载任务的信息，不是真正的文件内容；需要下载软件打开。',
          descEn: 'This is a BitTorrent file describing a download, not the content itself. Open it with a download client.',
          appId: null, altApps: [], preview: 'none', icon: 'download', risk: null,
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
          labelZh: '磁盘镜像/虚拟机', labelEn: 'Disk / virtual machine image',
          descZh: '这是磁盘镜像或虚拟机文件（如 ISO、VHD、OVA、OVF、VBox），相当于把光盘、硬盘或虚拟机打包成一个文件，可能用来安装系统或挂载查看。',
          descEn: 'This is a disk or virtual machine image (ISO, VHD, OVA, OVF, VBox and similar), packing a disc, disk or VM into one file for installation or mounting.',
          appId: 'explorer', altApps: [], preview: 'none', icon: 'harddrive', risk: null,
      },
      ofd: {
          labelZh: 'OFD 版式文档', labelEn: 'OFD document',
          descZh: '这是中国常用的 OFD 版式文档（电子发票、公文等），和 PDF 类似但格式不同，需要 WPS 或 OFD 阅读器打开。',
          descEn: 'This is a Chinese OFD document (e-invoices, official documents). It is similar to PDF but needs WPS or an OFD reader.',
          appId: 'wps', altApps: [], preview: 'none', icon: 'file-text', risk: null,
      },
      literature: {
          labelZh: '文献阅读文件', labelEn: 'Academic document',
          descZh: '这是知网、超星等数据库下载的文献文件（.caj/.nh/.kdh/.pdg/.uvz），需要 CAJViewer、超星阅读器或对应数据库阅读器打开。',
          descEn: 'This is an academic document from CNKI or Chaoxing (caj, nh, kdh, pdg, uvz). Open it with CAJViewer, Chaoxing Reader or the matching database reader.',
          appId: null, altApps: [], preview: 'none', icon: 'book', risk: null,
      },
      onenote: {
          labelZh: 'OneNote 笔记', labelEn: 'OneNote notes',
          descZh: '这是微软 OneNote 的笔记或笔记包（.one/.onepkg），需要 OneNote 或兼容的笔记软件打开。',
          descEn: 'This is a Microsoft OneNote notebook or package (one, onepkg). Open it with OneNote or a compatible notes app.',
          appId: null, altApps: [], preview: 'none', icon: 'note', risk: null,
      },
      mail: {
          labelZh: '邮件/Outlook 文件', labelEn: 'Mail / Outlook file',
          descZh: '这是 Outlook 的邮件或邮箱数据文件（.pst/.ost/.msg），通常需要在 Outlook 里打开或导入，不要直接当纯文本编辑。',
          descEn: 'This is an Outlook mail or mailbox data file (pst, ost, msg). Open or import it in Outlook rather than editing it as plain text.',
          appId: null, altApps: [], preview: 'none', icon: 'message', risk: null,
      },
      flash: {
          labelZh: 'Flash 动画', labelEn: 'Flash animation',
          descZh: '这是 Flash 动画或源文件（.swf/.fla），属于旧式网页动画格式；现代浏览器已不再支持，打开来源不明的旧 Flash 文件要注意安全。',
          descEn: 'This is a Flash animation or source file (swf, fla). Modern browsers no longer support Flash; be careful when opening files from untrusted sources.',
          appId: null, altApps: [], preview: 'none', icon: 'film', risk: null,
      },
      gcode: {
          labelZh: '3D 打印路径文件', labelEn: 'G-code toolpath',
          descZh: '这是 3D 打印切片后的 G-code 路径文件，里面是机器指令文本，可以用记事本查看；要真正打印时还需要发给打印机或打印软件。',
          descEn: 'This is a sliced 3D-printing G-code toolpath file. It is plain text you can inspect in Notepad; printing requires sending it to a printer or print host.',
          appId: 'notepad', altApps: ['vscode'], preview: 'text', icon: 'layers', risk: null,
      },
      backup: {
          labelZh: '备份文件', labelEn: 'Backup file',
          descZh: '这是一个备份副本（.bak），扩展名本身不说明原文件是什么格式；可以重命名回原扩展名，或用对应软件尝试打开。',
          descEn: 'This is a backup copy (.bak). The extension does not reveal the original format; rename it back or try opening it with the matching app.',
          appId: null, altApps: [], preview: 'none', icon: 'archive', risk: null,
      },
      'help-file': {
          labelZh: '旧版帮助文件', labelEn: 'Legacy help file',
          descZh: '这是旧版 Windows 帮助文件（.hlp），新系统通常没有自带打开它的程序；来源不明时不要随便安装旧帮助查看器。',
          descEn: 'This is a legacy Windows help file (hlp). New systems usually lack a viewer; avoid installing unknown legacy viewers for files from untrusted sources.',
          appId: null, altApps: [], preview: 'none', icon: 'help', risk: null,
      },
      certificate: {
          labelZh: '证书/密钥文件', labelEn: 'Certificate / key file',
          descZh: '这是数字证书或密钥文件（.cer/.crt/.pem/.pfx/.p12 等），用于证明身份或加密数据；不要随意发给陌生人，也不要安装来源不明的证书。',
          descEn: 'This is a digital certificate or key file (cer, crt, pem, pfx, p12 and similar) used to prove identity or encrypt data. Do not share it casually or install certificates from untrusted sources.',
          appId: null, altApps: [], preview: 'none', icon: 'shield', risk: null,
      },
      folder: {
          labelZh: '文件夹', labelEn: 'Folder',
          descZh: '这是一个文件夹，里面可以装很多文件。打开文件夹就能看到里面的内容。',
          descEn: 'This is a folder. Open it to see the files inside.',
          appId: 'explorer', altApps: [], preview: 'none', icon: 'folder', risk: null,
      },
  };
  /* 扩展名 → 类型。未登记的统一走 unknown，而不是瞎猜。
   * 这里刻意不引入 mime 库：扩展名足够覆盖桌面场景，也避免多一个依赖。 */
  exports.EXT_KIND = {
      /* 视频 */
      mp4: 'video', m4v: 'video', mkv: 'video', avi: 'video', mov: 'video',
      wmv: 'video', flv: 'video', webm: 'video', mpg: 'video',
      mpeg: 'video', rmvb: 'video', rm: 'video', '3gp': 'video', ogv: 'video',
      asf: 'video', f4v: 'video', m2ts: 'video', mts: 'video',
      m2v: 'video', vob: 'video', '3g2': 'video',
      divx: 'video', xvid: 'video', wtv: 'video', 'dvr-ms': 'video', tod: 'video',
      mxf: 'video', nsv: 'video', roq: 'video', yuv: 'video', ogm: 'video',
      amv: 'video', m2p: 'video', m1v: 'video', m2t: 'video', m4s: 'video',
      vp9: 'video', av1: 'video', h264: 'video', h265: 'video', hevc: 'video',
      '264': 'video', '265': 'video', vro: 'video', bik: 'video', smk: 'video',
      dav: 'video', ogx: 'video',
      /* 图片 */
      png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image',
      bmp: 'image', tif: 'image', tiff: 'image', ico: 'image', psd: 'image',
      raw: 'image', cr2: 'image', cr3: 'image', nef: 'image', arw: 'image',
      dng: 'image', heic: 'image', heif: 'image', avif: 'image', jxl: 'image',
      jfif: 'image', jpe: 'image', dds: 'image', exr: 'image', hdr: 'image', tga: 'image',
      pjp: 'image', pjpeg: 'image', apng: 'image', jp2: 'image', j2k: 'image',
      jpf: 'image', jpx: 'image', jpm: 'image', qoi: 'image', cur: 'image',
      icns: 'image', avifs: 'image', wbmp: 'image', pcx: 'image', ppm: 'image',
      pgm: 'image', pbm: 'image', pnm: 'image', xpm: 'image', xbm: 'image',
      ras: 'image', sgi: 'image', mng: 'image',
      crw: 'image', orf: 'image', rw2: 'image', raf: 'image', pef: 'image',
      srw: 'image', x3f: 'image', '3fr': 'image', erf: 'image', kdc: 'image',
      mrw: 'image', nrw: 'image', ptx: 'image', rwl: 'image', iiq: 'image',
      cap: 'image', eip: 'image',
      /* 矢量图 */
      svg: 'vector', svgz: 'vector', wmf: 'vector', emf: 'vector',
      /* 音频 */
      mp3: 'audio', wav: 'audio', flac: 'audio', aac: 'audio', m4a: 'audio',
      ogg: 'audio', wma: 'audio', opus: 'audio', ape: 'audio', mid: 'audio',
      midi: 'audio', aif: 'audio', aiff: 'audio', amr: 'audio', mka: 'audio',
      ac3: 'audio', dts: 'audio', m4b: 'audio', m4r: 'audio',
      mp1: 'audio', mp2: 'audio', mpga: 'audio', mpa: 'audio', awb: 'audio',
      alac: 'audio', caf: 'audio', wv: 'audio', tta: 'audio', tak: 'audio',
      dsf: 'audio', dff: 'audio', ra: 'audio', ram: 'audio', au: 'audio',
      snd: 'audio', voc: 'audio', spx: 'audio', oma: 'audio', aa3: 'audio',
      atrac: 'audio', eac3: 'audio', mlp: 'audio', thd: 'audio', dst: 'audio',
      adts: 'audio', loas: 'audio', m1a: 'audio',
      mod: 'audio', s3m: 'audio', it: 'audio', mo3: 'audio', stm: 'audio',
      mtm: 'audio', '669': 'audio', med: 'audio', far: 'audio', ult: 'audio',
      dsm: 'audio', okt: 'audio', gdm: 'audio', umx: 'audio', xm: 'audio',
      /* QQ 音乐加密音频 */
      qmc: 'qqmusic-audio', qmc0: 'qqmusic-audio', qmc2: 'qqmusic-audio',
      qmc3: 'qqmusic-audio', qmcflac: 'qqmusic-audio', qmcogg: 'qqmusic-audio',
      tkm: 'qqmusic-audio', tm0: 'qqmusic-audio', tm2: 'qqmusic-audio',
      tm3: 'qqmusic-audio', tm6: 'qqmusic-audio', mflac: 'qqmusic-audio',
      mflac0: 'qqmusic-audio', mgg: 'qqmusic-audio', mgg0: 'qqmusic-audio',
      mgg1: 'qqmusic-audio', mggl: 'qqmusic-audio', ofl_en: 'qqmusic-audio',
      /* 网易云音乐 / 酷狗 / 酷我加密音频 */
      ncm: 'netease-audio', uc: 'netease-audio', 'uc!': 'netease-audio',
      kgm: 'kugou-audio', kgma: 'kugou-audio', kgg: 'kugou-audio', vpr: 'kugou-audio',
      kwm: 'kuwo-audio',
      /* 其它版权保护音频与加密视频 */
      m4p: 'protected-audio', aa: 'protected-audio', aax: 'protected-audio',
      aaxc: 'protected-audio', mg3d: 'protected-audio', x2m: 'protected-audio',
      x3m: 'protected-audio', bkcmp3: 'protected-audio', bkcflac: 'protected-audio',
      qlv: 'protected-video', qsv: 'protected-video', kux: 'protected-video',
      mmp4: 'protected-video',
      /* 播放列表 / 字幕 */
      m3u: 'playlist', m3u8: 'playlist', pls: 'playlist', cue: 'playlist',
      xspf: 'playlist', asx: 'playlist', wpl: 'playlist', mpcpl: 'playlist',
      srt: 'subtitle', ass: 'subtitle', ssa: 'subtitle', vtt: 'subtitle',
      lrc: 'subtitle', sub: 'subtitle', idx: 'subtitle', smi: 'subtitle',
      sami: 'subtitle', ksc: 'subtitle', mks: 'subtitle', usf: 'subtitle',
      ttml: 'subtitle', dfxp: 'subtitle', sbv: 'subtitle',
      /* PDF 与办公文档 */
      pdf: 'pdf', xps: 'pdf', oxps: 'pdf',
      ofd: 'ofd', uof: 'ofd',
      doc: 'word', docx: 'word', odt: 'word', rtf: 'word', wps: 'word', wpt: 'word',
      /* 带宏的 Office 文档仍然是 Word/Excel/PPT，只是打开前多一道提醒。
       * 不映射的话会落到「未知文件」，小白看到的是最没有用的说明。 */
      docm: 'word', dot: 'word', dotx: 'word', dotm: 'word',
      ott: 'word', fodt: 'word', pages: 'word', wpd: 'word', abw: 'word',
      xls: 'spreadsheet', xlsx: 'spreadsheet', ods: 'spreadsheet', csv: 'spreadsheet',
      et: 'spreadsheet', ett: 'spreadsheet',
      xlsm: 'spreadsheet', xlsb: 'spreadsheet', xlt: 'spreadsheet',
      xltx: 'spreadsheet', xltm: 'spreadsheet', tsv: 'spreadsheet', tab: 'spreadsheet',
      fods: 'spreadsheet', ots: 'spreadsheet', numbers: 'spreadsheet',
      one: 'onenote', onepkg: 'onenote', pub: 'design-file',
      pst: 'mail', ost: 'mail', msg: 'mail',
      swf: 'flash', fla: 'flash',
      gcode: 'gcode',
      caj: 'literature', nh: 'literature', kdh: 'literature', pdg: 'literature', uvz: 'literature',
      ppt: 'slides', pptx: 'slides', odp: 'slides',
      pptm: 'slides', pps: 'slides', ppsx: 'slides', ppsm: 'slides',
      pot: 'slides', potx: 'slides', potm: 'slides',
      otp: 'slides', fodp: 'slides', key: 'slides', dps: 'slides', dpt: 'slides',
      /* 文本 / 代码 / 脚本 */
      txt: 'text', log: 'text', md: 'text', markdown: 'text', ini: 'text',
      cfg: 'text', conf: 'text', text: 'text', nfo: 'text', rst: 'text',
      adoc: 'text', asciidoc: 'text', org: 'text', tex: 'text', latex: 'text',
      bib: 'text', eml: 'text', ics: 'text', vcf: 'text', vcard: 'text', ris: 'text',
      json: 'code', xml: 'code', yaml: 'code', yml: 'code', toml: 'code',
      html: 'code', htm: 'code', css: 'code', js: 'code', mjs: 'code',
      cjs: 'code', jse: 'code', ts: 'code', jsx: 'code', tsx: 'code', py: 'code',
      pyw: 'code', pyi: 'code', ipynb: 'code', pyx: 'code', pxd: 'code', rpy: 'code',
      java: 'code', c: 'code', cpp: 'code', h: 'code', hpp: 'code',
      cxx: 'code', cc: 'code', hxx: 'code', hh: 'code', inl: 'code', ipp: 'code',
      go: 'code', rs: 'code', rb: 'code', php: 'code', gohtml: 'code',
      kt: 'code', kts: 'code', swift: 'code', cs: 'code', fs: 'code', fsx: 'code',
      fsi: 'code', fsscript: 'code', lua: 'code', pl: 'code', pm: 'code', r: 'code',
      dart: 'code', scala: 'code', sc: 'code', sbt: 'code', clj: 'code',
      cljs: 'code', cljc: 'code', cljd: 'code', edn: 'code', ex: 'code', exs: 'code',
      eex: 'code', heex: 'code', leex: 'code', erl: 'code', hrl: 'code',
      asm: 'code', s: 'code', m: 'code', mm: 'code', jl: 'code', hs: 'code',
      lhs: 'code', ml: 'code', mli: 'code', gleam: 'code', nix: 'code',
      tf: 'code', tfvars: 'code', hcl: 'code', sol: 'code', vy: 'code',
      groovy: 'code', gvy: 'code', vb: 'code', bas: 'code', vba: 'code',
      pas: 'code', pp: 'code', ada: 'code', adb: 'code', ads: 'code',
      cob: 'code', cbl: 'code', d: 'code', v: 'code', sv: 'code', svh: 'code',
      vh: 'code', vhdl: 'code', tcl: 'code', tk: 'code',
      awk: 'code', sed: 'code', f: 'code', f90: 'code', f95: 'code', for: 'code',
      sql: 'code', psql: 'code', hql: 'code', vue: 'code', svelte: 'code',
      astro: 'code', cr: 'code', nimble: 'code', zig: 'code', zon: 'code',
      odin: 'code', jai: 'code', mojo: 'code', rkt: 'code', scm: 'code',
      ss: 'code', lisp: 'code', lsp: 'code', cl: 'code', el: 'code', vim: 'code',
      gradle: 'code', properties: 'code', proto: 'code', graphql: 'code', gql: 'code',
      thrift: 'code', capnp: 'code', avsc: 'code', fbs: 'code', idl: 'code',
      wsdl: 'code', xsd: 'code', dtd: 'code', xaml: 'code', axaml: 'code',
      plist: 'code', strings: 'code', resx: 'code', rc: 'code', manifest: 'code',
      qml: 'code', qrc: 'code', pro: 'code', pri: 'code', cmake: 'code',
      mk: 'code', make: 'code', ninja: 'code', bazel: 'code', bzl: 'code',
      buck: 'code', meson: 'code', just: 'code', env: 'code', jsonc: 'code',
      json5: 'code', jsonl: 'code', ndjson: 'code', hjson: 'code', cson: 'code',
      ron: 'code', jsonnet: 'code', libsonnet: 'code', lock: 'code', sum: 'code',
      gv: 'code', puml: 'code', plantuml: 'code', mmd: 'code',
      scss: 'code', sass: 'code', less: 'code', styl: 'code', coffee: 'code',
      elm: 'code', xhtml: 'code', csproj: 'code', vbproj: 'code', fsproj: 'code',
      sln: 'code', slnx: 'code', props: 'code', targets: 'code',
      bat: 'script', cmd: 'script', ps1: 'script', psm1: 'script',
      psd1: 'script', ps1xml: 'script', bash: 'script', zsh: 'script',
      fish: 'script', ksh: 'script', csh: 'script', tcsh: 'script',
      ash: 'script', dash: 'script', nu: 'script', elvish: 'script', xonsh: 'script',
      command: 'script', workflow: 'script', applescript: 'script', scpt: 'script',
      sh: 'script', vbs: 'script', vbe: 'script', vbscript: 'script', ws: 'script',
      wsf: 'script', wsh: 'script', hta: 'script', reg: 'script',
      inf: 'script', scf: 'script', msc: 'script', ahk: 'script', au3: 'script',
      nsi: 'script', nsh: 'script', iss: 'script', btm: 'script',
      /* 压缩包与磁盘镜像 */
      zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive',
      gz: 'archive', tgz: 'archive', bz2: 'archive', xz: 'archive',
      cab: 'archive', lzh: 'archive', iso: 'disk', img: 'disk',
      zst: 'archive', arj: 'archive', ace: 'archive', arc: 'archive',
      cpio: 'archive', rpm: 'archive', deb: 'archive', sit: 'archive', sitx: 'archive',
      tbz: 'archive', tbz2: 'archive', txz: 'archive', tzst: 'archive',
      z: 'archive', lz: 'archive', lzma: 'archive', lz4: 'archive', lzo: 'archive',
      br: 'archive', zstd: 'archive', sz: 'archive', '001': 'archive',
      '002': 'archive', '003': 'archive', '004': 'archive', '005': 'archive',
      z01: 'archive', z02: 'archive', z03: 'archive', z04: 'archive', z05: 'archive',
      z06: 'archive', z07: 'archive', z08: 'archive', z09: 'archive', unitypackage: 'archive',
      bak: 'backup', hlp: 'help-file',
      cer: 'certificate', crt: 'certificate', pem: 'certificate', pfx: 'certificate',
      p12: 'certificate', der: 'certificate', csr: 'certificate', p7b: 'certificate', p7c: 'certificate',
      xapk: 'archive', apks: 'archive', obb: 'archive', ipa: 'archive', aab: 'archive',
      war: 'archive', ear: 'archive', nupkg: 'archive', vsix: 'archive',
      crx: 'archive', xpi: 'archive', whl: 'archive', egg: 'archive',
      gem: 'archive', crate: 'archive', phar: 'archive', jmod: 'archive',
      pak: 'archive', vpk: 'archive', bsa: 'archive', ba2: 'archive',
      xar: 'archive', pkg: 'archive', mpkg: 'archive', apkm: 'archive',
      ima: 'disk', wim: 'disk', swm: 'disk', esd: 'disk', gho: 'disk',
      ghs: 'disk', ffu: 'disk', nrg: 'disk', mdf: 'disk', mds: 'disk',
      ccd: 'disk', cso: 'disk', daa: 'disk', uif: 'disk', isz: 'disk',
      pdi: 'disk', b5t: 'disk', b6t: 'disk', bwt: 'disk', cdi: 'disk',
      gi: 'disk', hdd: 'disk', hds: 'disk', vfd: 'disk', v2i: 'disk',
      e01: 'disk', ex01: 'disk', aff: 'disk', aff4: 'disk', ad1: 'disk',
      sparseimage: 'disk',
      vhd: 'disk', vhdx: 'disk', dmg: 'disk', vmdk: 'disk', vdi: 'disk', qcow2: 'disk',
      ova: 'disk', ovf: 'disk', vbox: 'disk',
      /* 字体 */
      ttf: 'font', otf: 'font', woff: 'font', woff2: 'font', ttc: 'font', eot: 'font',
      otc: 'font', dfont: 'font', pfb: 'font', pfm: 'font', afm: 'font',
      fon: 'font', fnt: 'font', bdf: 'font', pcf: 'font', pfa: 'font', suit: 'font',
      /* 电子书 */
      epub: 'ebook', mobi: 'ebook', azw3: 'ebook', azw: 'ebook', fb2: 'ebook',
      djvu: 'ebook', chm: 'ebook', lit: 'ebook', azw4: 'ebook', kfx: 'ebook',
      prc: 'ebook', cbz: 'ebook', cbr: 'ebook', cb7: 'ebook', cbt: 'ebook',
      cba: 'ebook', ibooks: 'ebook', oebzip: 'ebook',
      /* 设计源文件 / 图表 */
      ai: 'design-file', eps: 'design-file', cdr: 'design-file', cmx: 'design-file',
      sketch: 'design-file', fig: 'design-file', xd: 'design-file',
      afdesign: 'design-file', afphoto: 'design-file', indd: 'design-file',
      indt: 'design-file', idml: 'design-file', psb: 'design-file',
      kra: 'design-file', xcf: 'design-file', clip: 'design-file', csp: 'design-file',
      ora: 'design-file', ase: 'design-file', aseprite: 'design-file',
      vsd: 'diagram', vsdx: 'diagram', vsdm: 'diagram', vssx: 'diagram',
      vssm: 'diagram', vstx: 'diagram', vstm: 'diagram', mpp: 'diagram',
      mpt: 'diagram', xmind: 'diagram', mmap: 'diagram',
      mindnode: 'diagram', drawio: 'diagram', dio: 'diagram', opml: 'diagram',
      /* 数据 / 科研 / 种子 */
      sqlite: 'data', sqlite3: 'data', sqlite2: 'data', db: 'data', mdb: 'data',
      accdb: 'data', dbf: 'data', ldf: 'data', ndf: 'data',
      parquet: 'data', avro: 'data', orc: 'data', feather: 'data', arrow: 'data',
      h5: 'data', hdf5: 'data', hdf: 'data', nc: 'data', nc4: 'data', cdf: 'data',
      mat: 'data', rdata: 'data', rds: 'data', sav: 'data', dta: 'data',
      sas7bdat: 'data', xpt: 'data', pkl: 'data', pickle: 'data', joblib: 'data',
      npy: 'data', npz: 'data', pt: 'data', pth: 'data', ckpt: 'data',
      onnx: 'data', tflite: 'data', safetensors: 'data', gguf: 'data', ggml: 'data',
      dat: 'data', data: 'data', bin: 'data', dump: 'data', dmp: 'data',
      mdmp: 'data', etl: 'data', trace: 'data', dcm: 'data', dicom: 'data',
      fits: 'data', fit: 'data', fts: 'data', cif: 'data', mol: 'data',
      mol2: 'data', sdf: 'data', xyz: 'data', pdb: 'data',
      torrent: 'torrent',
      /* CAD 图纸 / 3D 模型 */
      dwg: 'cad', dxf: 'cad', dwf: 'cad', dgn: 'cad', rvt: 'cad', rfa: 'cad',
      rte: 'cad', rft: 'cad', ifc: 'cad', ifczip: 'cad', skp: 'cad',
      igs: 'cad', iges: 'cad', x_t: 'cad', x_b: 'cad', xmt_txt: 'cad',
      xmt_bin: 'cad', sat: 'cad', sldprt: 'cad', sldasm: 'cad', slddrw: 'cad',
      slddrt: 'cad', catpart: 'cad', catproduct: 'cad', catdrawing: 'cad',
      ipt: 'cad', iam: 'cad', idw: 'cad', '3dm': 'cad', fcstd: 'cad',
      f3d: 'cad', easm: 'cad', eprt: 'cad', gbr: 'cad', ger: 'cad',
      pcb: 'cad', sch: 'cad', kicad_pcb: 'cad', kicad_sch: 'cad',
      kicad_mod: 'cad', kicad_pro: 'cad', brd: 'cad', lay: 'cad', lbr: 'cad',
      drl: 'cad', excellon: 'cad', prt: 'cad', drw: 'cad',
      stl: 'model3d', obj: 'model3d', fbx: 'model3d', '3ds': 'model3d',
      blend: 'model3d', step: 'model3d', stp: 'model3d', gltf: 'model3d',
      glb: 'model3d', dae: 'model3d', ply: 'model3d', usd: 'model3d',
      usda: 'model3d', usdc: 'model3d', usdz: 'model3d', abc: 'model3d',
      lwo: 'model3d', lws: 'model3d', ma: 'model3d', mb: 'model3d',
      c4d: 'model3d', max: 'model3d', '3mf': 'model3d', amf: 'model3d',
      x3d: 'model3d', x3db: 'model3d', wrl: 'model3d', vrml: 'model3d',
      '3dxml': 'model3d', bvh: 'model3d', zprj: 'model3d',
      /* 程序与安装包 */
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
      if (i <= 0 || i === base.length - 1)
          return '';
      return base.slice(i + 1).toLowerCase();
  }
  /**
   * 按路径判断类型。
   * @param {string} p
   * @param {{isDir?: boolean}} [opts]
   * @returns {object} 带 id / ext / label / desc / appId / altApps / preview / icon / risk 的普通对象
   */
  function kindOf(p, opts) {
      if (opts && opts.isDir)
          return Object.assign({ id: 'folder', ext: '', unsafeDefault: false }, exports.KINDS.folder);
      const ext = extOf(p);
      let id = Object.prototype.hasOwnProperty.call(exports.EXT_KIND, ext) ? exports.EXT_KIND[ext] : null;
      let risk = null;
      if (MACRO_EXT.has(ext))
          risk = 'macro';
      if (LINK_EXT.has(ext)) {
          id = 'unknown';
          risk = 'link';
      }
      if (!id)
          id = 'unknown';
      const k = exports.KINDS[id] || exports.KINDS.unknown;
      const unsafeDefault = id === 'code' && UNSAFE_DEFAULT_EXT.has(ext);
      return Object.assign({ id, ext, unsafeDefault }, k, { risk: risk || k.risk });
  }
  /** 该路径是否属于「系统默认关联可能直接执行」的代码文件。
   * 与 kindOf 共用同一张扩展名表；isDir 时永远返回 false。 */
  function isUnsafeDefault(p, opts) {
      return !!kindOf(p, opts).unsafeDefault;
  }
  /* 兜底类型要显式写出来，避免 kindOf 返回 undefined 时界面出现空白。 */
  exports.KINDS.unknown = {
      labelZh: '未知文件', labelEn: 'Unknown file',
      descZh: '这个文件没有常见的扩展名，暂时看不出它是做什么的。可以先用文件夹打开看看，或者选择其他应用试试。',
      descEn: 'This file has no common extension, so its purpose is unclear. Open its folder or choose another app to try.',
      appId: null, altApps: [], preview: 'none', icon: 'file', risk: null,
  };
  function isDangerous(p) {
      const k = kindOf(p);
      return k.id === 'executable' || !!k.risk;
  }
  function allExts() {
      return Object.keys(exports.EXT_KIND).sort();
  }

  return exports;
});
