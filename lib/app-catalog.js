/* 推荐软件目录：给「超级拖拽」用的一张小表。
 *
 * ============ 为什么只放这么几个 ============
 * 小白不需要「20 个播放器任选」。每个文件类型只给一个默认软件；表里多出来的
 * 只用于「更多」里的备选。默认软件必须满足三个条件：
 *   ① 免费或系统自带；② 安装包来源可校验；③ 能真正打开对应格式。
 * 所以没有把需要付费、需要注册、或来源不明的软件放进来。
 *
 * ============ winget 优先 ============
 * 应用内「安装并打开」走 winget：它自带官方下载地址与 SHA256，省得我们
 * 维护一堆会过期的直链；没有 winget 时才回退到 officialUrl 网页。
 * 这张表里的 wingetId 都用 `winget search --id ... --exact` 核对过。
 *
 * ============ 路径只用于「检测已安装」 ============
 * 主进程按 paths 逐个 existsSync；不扫描全盘、不读注册表，避免慢和误判。
 * 检测不到不等于一定没装（例如 WPS 允许装到 D 盘），所以界面文案是
 * 「没有找到」而不是「没有安装」，并保留「打开」让系统默认程序再试一次。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.AppCatalog = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  'use strict';

  const APPS = {
    potplayer: {
      nameZh: 'PotPlayer', nameEn: 'PotPlayer',
      wingetId: 'Daum.PotPlayer', officialUrl: 'https://potplayer.tv/',
      sizeZh: '约 50 MB', sizeEn: 'about 50 MB',
      noteZh: '免费，视频格式支持很全。', noteEn: 'Free; supports many video formats.',
      paths: [
        '%ProgramFiles%\\DAUM\\PotPlayer\\PotPlayerMini64.exe',
        '%ProgramFiles(x86)%\\DAUM\\PotPlayer\\PotPlayerMini.exe',
        '%LOCALAPPDATA%\\Programs\\DAUM\\PotPlayer\\PotPlayerMini64.exe',
      ],
    },
    honeyview: {
      nameZh: 'Honeyview', nameEn: 'Honeyview',
      wingetId: 'Bandisoft.Honeyview', officialUrl: 'https://en.bandisoft.com/honeyview/',
      sizeZh: '约 8 MB', sizeEn: 'about 8 MB',
      noteZh: '免费、打开图片很快；官方已停止更新，但仍可正常使用。',
      noteEn: 'Free and fast; the vendor has stopped updates, but it still works.',
      discontinued: true,
      paths: [
        '%ProgramFiles%\\Honeyview\\Honeyview.exe',
        '%ProgramFiles(x86)%\\Honeyview\\Honeyview.exe',
        '%LOCALAPPDATA%\\Programs\\Honeyview\\Honeyview.exe',
      ],
    },
    vlc: {
      nameZh: 'VLC', nameEn: 'VLC',
      wingetId: 'VideoLAN.VLC', officialUrl: 'https://www.videolan.org/vlc/',
      sizeZh: '约 40 MB', sizeEn: 'about 40 MB',
      noteZh: '免费开源，几乎什么都能播。', noteEn: 'Free and open source; plays almost everything.',
      paths: [
        '%ProgramFiles%\\VideoLAN\\VLC\\vlc.exe',
        '%ProgramFiles(x86)%\\VideoLAN\\VLC\\vlc.exe',
      ],
    },
    wmp: {
      nameZh: 'Windows Media Player', nameEn: 'Windows Media Player',
      wingetId: null, officialUrl: 'https://support.microsoft.com/windows',
      sizeZh: '系统自带', sizeEn: 'built in', builtin: true,
      noteZh: 'Windows 自带，兼容性一般。', noteEn: 'Built into Windows; limited format support.',
      paths: [
        '%ProgramFiles(x86)%\\Windows Media Player\\wmplayer.exe',
        '%ProgramFiles%\\Windows Media Player\\wmplayer.exe',
      ],
    },
    edge: {
      nameZh: 'Microsoft Edge', nameEn: 'Microsoft Edge',
      wingetId: 'Microsoft.Edge', officialUrl: 'https://www.microsoft.com/edge',
      sizeZh: '系统自带', sizeEn: 'built in', builtin: true,
      noteZh: 'Windows 自带，能看 PDF 和网页。', noteEn: 'Built into Windows; opens PDFs and web pages.',
      paths: [
        '%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe',
        '%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe',
      ],
    },
    wps: {
      nameZh: 'WPS Office', nameEn: 'WPS Office',
      wingetId: 'Kingsoft.WPSOffice', officialUrl: 'https://www.wps.cn/',
      sizeZh: '约 200 MB', sizeEn: 'about 200 MB',
      noteZh: '免费，能打开 Word、Excel、PPT 和 PDF。', noteEn: 'Free; opens Word, Excel, PPT and PDF.',
      paths: [
        '%ProgramFiles%\\Kingsoft\\WPS Office\\ksolaunch.exe',
        '%ProgramFiles(x86)%\\Kingsoft\\WPS Office\\ksolaunch.exe',
        '%LOCALAPPDATA%\\Kingsoft\\WPS Office\\ksolaunch.exe',
        /* WPS 安装器允许把整个目录放到非系统盘；只作为兜底，存在才命中。 */
        'D:\\Program Files (x86)\\Kingsoft\\WPS Office\\ksolaunch.exe',
        'D:\\Program Files\\Kingsoft\\WPS Office\\ksolaunch.exe',
      ],
    },
    libreoffice: {
      nameZh: 'LibreOffice', nameEn: 'LibreOffice',
      wingetId: 'TheDocumentFoundation.LibreOffice', officialUrl: 'https://www.libreoffice.org/',
      sizeZh: '约 300 MB', sizeEn: 'about 300 MB',
      noteZh: '免费开源，能替代 Office。', noteEn: 'Free and open source Office alternative.',
      paths: [
        '%ProgramFiles%\\LibreOffice\\program\\soffice.exe',
        '%ProgramFiles(x86)%\\LibreOffice\\program\\soffice.exe',
      ],
    },
    'office-word': {
      nameZh: 'Microsoft Word', nameEn: 'Microsoft Word',
      wingetId: null, officialUrl: 'https://www.microsoft.com/microsoft-365',
      sizeZh: '需 Office', sizeEn: 'requires Office', builtin: true,
      noteZh: '如果电脑里有 Office，可以直接用。', noteEn: 'Use it if Office is installed.',
      paths: [
        '%ProgramFiles%\\Microsoft Office\\Root\\Office16\\WINWORD.EXE',
        '%ProgramFiles(x86)%\\Microsoft Office\\Root\\Office16\\WINWORD.EXE',
        '%ProgramFiles%\\Microsoft Office\\root\\Office16\\WINWORD.EXE',
      ],
    },
    'office-excel': {
      nameZh: 'Microsoft Excel', nameEn: 'Microsoft Excel',
      wingetId: null, officialUrl: 'https://www.microsoft.com/microsoft-365',
      sizeZh: '需 Office', sizeEn: 'requires Office', builtin: true,
      noteZh: '如果电脑里有 Office，可以直接用。', noteEn: 'Use it if Office is installed.',
      paths: [
        '%ProgramFiles%\\Microsoft Office\\Root\\Office16\\EXCEL.EXE',
        '%ProgramFiles(x86)%\\Microsoft Office\\Root\\Office16\\EXCEL.EXE',
        '%ProgramFiles%\\Microsoft Office\\root\\Office16\\EXCEL.EXE',
      ],
    },
    'office-powerpoint': {
      nameZh: 'Microsoft PowerPoint', nameEn: 'Microsoft PowerPoint',
      wingetId: null, officialUrl: 'https://www.microsoft.com/microsoft-365',
      sizeZh: '需 Office', sizeEn: 'requires Office', builtin: true,
      noteZh: '如果电脑里有 Office，可以直接用。', noteEn: 'Use it if Office is installed.',
      paths: [
        '%ProgramFiles%\\Microsoft Office\\Root\\Office16\\POWERPNT.EXE',
        '%ProgramFiles(x86)%\\Microsoft Office\\Root\\Office16\\POWERPNT.EXE',
        '%ProgramFiles%\\Microsoft Office\\root\\Office16\\POWERPNT.EXE',
      ],
    },
    notepad: {
      nameZh: '记事本', nameEn: 'Notepad',
      wingetId: null, officialUrl: 'https://support.microsoft.com/windows',
      sizeZh: '系统自带', sizeEn: 'built in', builtin: true,
      noteZh: 'Windows 自带，打开纯文本最快。', noteEn: 'Built into Windows; fastest for plain text.',
      paths: ['%WINDIR%\\notepad.exe', '%WINDIR%\\System32\\notepad.exe'],
    },
    vscode: {
      nameZh: 'Visual Studio Code', nameEn: 'Visual Studio Code',
      wingetId: 'Microsoft.VisualStudioCode', officialUrl: 'https://code.visualstudio.com/',
      sizeZh: '约 100 MB', sizeEn: 'about 100 MB',
      noteZh: '免费，适合看代码和配置文件。', noteEn: 'Free; good for code and config files.',
      paths: [
        '%LOCALAPPDATA%\\Programs\\Microsoft VS Code\\Code.exe',
        '%ProgramFiles%\\Microsoft VS Code\\Code.exe',
      ],
    },
    '7zip': {
      nameZh: '7-Zip', nameEn: '7-Zip',
      wingetId: '7zip.7zip', officialUrl: 'https://www.7-zip.org/',
      sizeZh: '约 2 MB', sizeEn: 'about 2 MB',
      noteZh: '免费开源，能解压 zip、7z、rar 等。', noteEn: 'Free and open source; handles zip, 7z, rar and more.',
      paths: [
        '%ProgramFiles%\\7-Zip\\7zFM.exe',
        '%ProgramFiles(x86)%\\7-Zip\\7zFM.exe',
      ],
    },
    bandizip: {
      nameZh: 'Bandizip', nameEn: 'Bandizip',
      wingetId: 'Bandisoft.Bandizip', officialUrl: 'https://www.bandisoft.com/bandizip/',
      sizeZh: '约 10 MB', sizeEn: 'about 10 MB',
      noteZh: '免费，解压界面比 7-Zip 更直观。', noteEn: 'Free; easier interface than 7-Zip.',
      paths: [
        '%ProgramFiles%\\Bandizip\\Bandizip.exe',
        '%ProgramFiles(x86)%\\Bandizip\\Bandizip.exe',
      ],
    },
    '360zip': {
      nameZh: '360压缩', nameEn: '360 Zip',
      wingetId: '360.360Zip', officialUrl: 'https://yasuo.360.cn/',
      sizeZh: '约 10 MB', sizeEn: 'about 10 MB',
      noteZh: '免费，国内常用；支持 zip、7z、rar 等常见压缩包。',
      noteEn: 'Free and widely used in China; opens zip, 7z, rar and more.',
      paths: [
        '%ProgramFiles(x86)%\\360\\360zip\\360zip.exe',
        '%ProgramFiles%\\360\\360zip\\360zip.exe',
        '%ProgramFiles%\\360\\360safe\\360zip\\360zip.exe',
        '%LOCALAPPDATA%\\360\\360zip\\360zip.exe',
        'D:\\Program Files (x86)\\360\\360zip\\360zip.exe',
        'D:\\Program Files\\360\\360zip\\360zip.exe',
      ],
    },
    explorer: {
      nameZh: '文件资源管理器', nameEn: 'File Explorer',
      wingetId: null, officialUrl: 'https://support.microsoft.com/windows',
      sizeZh: '系统自带', sizeEn: 'built in', builtin: true,
      noteZh: 'Windows 自带的文件管理器。', noteEn: 'Built into Windows.',
      paths: ['%WINDIR%\\explorer.exe'],
    },
    sumatra: {
      nameZh: 'SumatraPDF', nameEn: 'SumatraPDF',
      wingetId: 'SumatraPDF.SumatraPDF', officialUrl: 'https://www.sumatrapdfreader.org/',
      sizeZh: '约 10 MB', sizeEn: 'about 10 MB',
      noteZh: '免费开源，看 PDF 和电子书很轻快。', noteEn: 'Free and open source; light PDF/e-book reader.',
      paths: [
        '%ProgramFiles%\\SumatraPDF\\SumatraPDF.exe',
        '%ProgramFiles(x86)%\\SumatraPDF\\SumatraPDF.exe',
        '%LOCALAPPDATA%\\SumatraPDF\\SumatraPDF.exe',
      ],
    },
    fontview: {
      nameZh: '字体查看器', nameEn: 'Font Viewer',
      wingetId: null, officialUrl: 'https://support.microsoft.com/windows',
      sizeZh: '系统自带', sizeEn: 'built in', builtin: true,
      noteZh: 'Windows 自带，双击字体就能预览。', noteEn: 'Built into Windows; preview fonts.',
      paths: ['%WINDIR%\\System32\\fontview.exe'],
    },
    'three-d-viewer': {
      nameZh: '3D 查看器', nameEn: '3D Viewer',
      wingetId: null, officialUrl: 'https://www.microsoft.com/store/apps/9NBLGGH42THS',
      sizeZh: '系统应用', sizeEn: 'system app', builtin: true,
      noteZh: 'Windows 自带的 3D 查看器；没有时可去 Microsoft Store 安装。',
      noteEn: 'Built-in 3D viewer; install from Microsoft Store if missing.',
      paths: [],
    },
    dwgtrueview: {
      nameZh: 'DWG TrueView', nameEn: 'DWG TrueView',
      wingetId: null, officialUrl: 'https://www.autodesk.com/viewers',
      sizeZh: '需从官网下载', sizeEn: 'download from vendor',
      noteZh: 'Autodesk 官方免费查看器，装完才能看 DWG 图纸。',
      noteEn: 'Autodesk free viewer; install it to open DWG drawings.',
      paths: [],
    },
    imageglass: {
      nameZh: 'ImageGlass', nameEn: 'ImageGlass',
      wingetId: null, officialUrl: 'https://imageglass.org/',
      sizeZh: '约 30 MB', sizeEn: 'about 30 MB',
      noteZh: '免费开源，支持新图片格式。', noteEn: 'Free and open source; supports newer image formats.',
      paths: [],
    },
    photos: {
      nameZh: 'Windows 照片', nameEn: 'Windows Photos',
      wingetId: null, officialUrl: 'https://www.microsoft.com/store/apps/9WZDNCRFJBH4',
      sizeZh: '系统自带', sizeEn: 'built in', builtin: true,
      /* Windows 照片是 UWP，没有固定 exe 路径；它又是最常见的图片打开方式。
       * 只按 paths 检测会把它永远判成“没装”，于是图片卡片会推荐安装
       * Honeyview，哪怕系统自带照片完全够用。这个标记只影响“可用性判断”，
       * 不会让主进程去 spawn 一个不存在的 exe：SUPER.OPEN 对 builtin
       * 仍走 shell.openPath。 */
      alwaysAvailable: true,
      noteZh: 'Windows 自带，能看常见图片。', noteEn: 'Built into Windows; opens common images.',
      paths: [],
    },
  };

  /* App Paths 注册表键名（只写 exe 文件名，目录由检测端补）。
   * 固定 paths 找不到时，还会查这三个根：
   *   HKLM\SOFTWARE\...\App Paths
   *   HKLM\SOFTWARE\WOW6432Node\...\App Paths
   *   HKCU\SOFTWARE\...\App Paths
   * 覆盖「装在 D 盘」「绿色版注册过 App Paths」的情况；没有登记键的
   * 应用不写，避免查一堆不存在的键。 */
  const APP_PATHS = {
    potplayer: ['PotPlayerMini64.exe', 'PotPlayerMini.exe'],
    honeyview: ['Honeyview.exe'],
    vlc: ['vlc.exe'],
    wmp: ['wmplayer.exe'],
    edge: ['msedge.exe'],
    wps: ['wps.exe', 'ksolaunch.exe'],
    libreoffice: ['soffice.exe'],
    'office-word': ['WINWORD.EXE'],
    'office-excel': ['EXCEL.EXE'],
    'office-powerpoint': ['POWERPNT.EXE'],
    notepad: ['notepad.exe'],
    vscode: ['Code.exe'],
    '7zip': ['7zFM.exe'],
    bandizip: ['Bandizip.exe'],
    '360zip': ['360zip.exe'],
    explorer: ['explorer.exe'],
    sumatra: ['SumatraPDF.exe'],
    fontview: ['fontview.exe'],
    dwgtrueview: ['DWGViewer.exe'],
    imageglass: ['ImageGlass.exe'],
  };

  function get(id) { return Object.prototype.hasOwnProperty.call(APPS, id) ? APPS[id] : null; }
  function appPathsOf(id) {
    return Object.prototype.hasOwnProperty.call(APP_PATHS, id) ? APP_PATHS[id].slice() : [];
  }
  function nameOf(id, lang) {
    const a = get(id);
    if (!a) return id || '';
    return lang === 'en' ? a.nameEn : a.nameZh;
  }
  function noteOf(id, lang) {
    const a = get(id);
    if (!a) return '';
    return lang === 'en' ? a.noteEn : a.noteZh;
  }
  function canInstall(id) {
    const a = get(id);
    return !!(a && a.wingetId);
  }
  return { APPS, get, appPathsOf, nameOf, noteOf, canInstall, all: () => Object.keys(APPS) };
});
