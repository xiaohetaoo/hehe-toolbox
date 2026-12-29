'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["AppCatalog"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.APP_PATHS = exports.APPS = void 0;
  exports.get = get;
  exports.appPathsOf = appPathsOf;
  exports.nameOf = nameOf;
  exports.noteOf = noteOf;
  exports.licenseOf = licenseOf;
  exports.riskOf = riskOf;
  exports.directOf = directOf;
  exports.installModeOf = installModeOf;
  exports.canInstall = canInstall;
  exports.all = all;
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
          /* 记事本是 Windows 的固定能力；即使 %WINDIR%\notepad.exe 被商店版
           * 重定向/检测不到，也应该允许 safe fallback。主进程对 notepad 有
           * 专门的 spawn 路径，不会把 .py/.bat 交给 shell 关联执行。 */
          alwaysAvailable: true,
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
      qqmusic: {
          nameZh: 'QQ 音乐', nameEn: 'QQ Music',
          wingetId: null, officialUrl: 'https://y.qq.com/',
          sizeZh: '约 200 MB', sizeEn: 'about 200 MB',
          noteZh: '腾讯官方音乐客户端；播放 QQ 音乐加密音频需要登录原账号。',
          noteEn: 'Tencent official music app; QQ Music encrypted audio needs the matching account.',
          paths: [
              '%ProgramFiles(x86)%\\Tencent\\QQMusic\\QQMusic.exe',
              '%ProgramFiles%\\Tencent\\QQMusic\\QQMusic.exe',
              '%LOCALAPPDATA%\\Tencent\\QQMusic\\QQMusic.exe',
          ],
      },
      'netease-music': {
          nameZh: '网易云音乐', nameEn: 'NetEase Cloud Music',
          wingetId: null, officialUrl: 'https://music.163.com/',
          sizeZh: '约 200 MB', sizeEn: 'about 200 MB',
          noteZh: '网易云音乐官方客户端；播放 ncm 等加密音频需要登录原账号。',
          noteEn: 'Official NetEase Cloud Music app; encrypted formats like ncm need the matching account.',
          paths: [
              '%ProgramFiles(x86)%\\NetEase\\CloudMusic\\cloudmusic.exe',
              '%ProgramFiles%\\NetEase\\CloudMusic\\cloudmusic.exe',
              '%LOCALAPPDATA%\\NetEase\\CloudMusic\\cloudmusic.exe',
          ],
      },
      'kugou-music': {
          nameZh: '酷狗音乐', nameEn: 'Kugou Music',
          wingetId: null, officialUrl: 'https://www.kugou.com/',
          sizeZh: '约 150 MB', sizeEn: 'about 150 MB',
          noteZh: '酷狗音乐官方客户端；播放 kgm 等加密音频需要登录原账号。',
          noteEn: 'Official Kugou Music app; encrypted formats like kgm need the matching account.',
          paths: [
              '%ProgramFiles(x86)%\\Kugou\\KugouMusic\\KGMusic.exe',
              '%ProgramFiles%\\Kugou\\KugouMusic\\KGMusic.exe',
              '%LOCALAPPDATA%\\Kugou\\KGMusic\\KGMusic.exe',
          ],
      },
      'kuwo-music': {
          nameZh: '酷我音乐', nameEn: 'Kuwo Music',
          wingetId: null, officialUrl: 'https://www.kuwo.cn/',
          sizeZh: '约 150 MB', sizeEn: 'about 150 MB',
          noteZh: '酷我音乐官方客户端；播放 kwm 加密音频需要登录原账号。',
          noteEn: 'Official Kuwo Music app; encrypted kwm audio needs the matching account.',
          paths: [
              '%ProgramFiles(x86)%\\Kuwo\\KWMusic\\kwmusic.exe',
              '%ProgramFiles%\\Kuwo\\KWMusic\\kwmusic.exe',
              '%LOCALAPPDATA%\\Kuwo\\KWMusic\\kwmusic.exe',
          ],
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
      /* ============ 需要另装的外部功能软件（软件库 / 搜索推荐用） ============
       * 这些不是文件关联打开器，而是「工具箱不内置，但用户常搜」的整机软件：
       * 人声分离、语音转文字、直播录屏、PDF 编辑、系统维护等。
       * 安装路线：wingetId 优先；没装 winget 时只有 direct 项（固定版本号、
       * 官方 HTTPS 直链、SHA-256、体积）才走应用内直下，其余回退官网。
       * direct 字段由主进程 app-installer.ts 再次校验域名白名单与哈希，界面不能传 URL。 */
      uvr: {
          nameZh: 'Ultimate Vocal Remover (UVR)', nameEn: 'Ultimate Vocal Remover (UVR)',
          wingetId: 'Anjok07.UltimateVocalRemover', officialUrl: 'https://github.com/Anjok07/ultimatevocalremovergui',
          direct: {
              version: '6.0.3',
              url: 'https://github.com/Anjok07/ultimatevocalremovergui/releases/download/v6.0.3/UVR_v6.0.3_setup.exe',
              sha256: '2ec2434ef432e615ef575fb28b5f3ea530fded41c5cae5955443dd2cc1bda51b',
              size: 1828524610, fileName: 'UVR_v6.0.3_setup.exe', interactive: true,
          },
          sizeZh: '约 1.8 GB', sizeEn: 'about 1.8 GB',
          noteZh: '免费的人声分离工具，可把歌曲分成人声和伴奏；安装包较大，处理速度取决于电脑配置。',
          noteEn: 'Free vocal remover that splits a song into vocals and instrumental; the installer is large and processing speed depends on your PC.',
          licenseZh: '免费软件', licenseEn: 'Freeware',
          riskZh: '安装包约 1.8 GB，下载和安装都需要较长时间；用 CPU 处理一首歌可能要等一会儿。',
          riskEn: 'The installer is about 1.8 GB and may take a while; CPU processing a song can take some time.',
          paths: [
              '%LOCALAPPDATA%\\Programs\\Ultimate Vocal Remover\\UVR.exe',
              '%LOCALAPPDATA%\\Programs\\Ultimate Vocal Remover\\Ultimate Vocal Remover.exe',
          ],
      },
      balabolka: {
          nameZh: 'Balabolka', nameEn: 'Balabolka',
          wingetId: 'CrossPlusA.Balabolka', officialUrl: 'https://www.cross-plus-a.com/balabolka.htm',
          sizeZh: '约 35 MB', sizeEn: 'about 35 MB',
          noteZh: '免费的文字转语音朗读软件，使用 Windows 自带语音；适合把文字读出来或保存成音频，不是 AI 配音。',
          noteEn: 'Free text-to-speech reader using Windows voices; good for reading text aloud or saving audio, not AI voice cloning.',
          licenseZh: '免费软件', licenseEn: 'Freeware',
          paths: [
              '%LOCALAPPDATA%\\Programs\\Balabolka\\balabolka.exe',
              '%ProgramFiles(x86)%\\Balabolka\\balabolka.exe',
          ],
      },
      buzz: {
          nameZh: 'Buzz', nameEn: 'Buzz',
          wingetId: 'ChidiWilliams.Buzz', officialUrl: 'https://github.com/chidiwilliams/buzz',
          sizeZh: '约 300 MB', sizeEn: 'about 300 MB',
          noteZh: '免费开源的语音转文字和字幕工具，可离线转写录音、播客和视频；首次使用可能要下载识别模型。',
          noteEn: 'Free open-source speech-to-text and caption tool for offline transcription; it may download a speech model on first use.',
          licenseZh: 'MIT 开源', licenseEn: 'MIT open source',
          riskZh: '首次使用可能需要下载较大的语音识别模型；长录音转写会比较慢，有独立显卡会快一些。',
          riskEn: 'It may download a large speech model on first use; long recordings take time, and a dedicated GPU helps.',
          paths: [
              '%LOCALAPPDATA%\\Programs\\Buzz\\Buzz.exe',
              '%ProgramFiles%\\Buzz\\Buzz.exe',
          ],
      },
      obs: {
          nameZh: 'OBS Studio', nameEn: 'OBS Studio',
          wingetId: 'OBSProject.OBSStudio', officialUrl: 'https://obsproject.com/',
          sizeZh: '约 190 MB', sizeEn: 'about 190 MB',
          noteZh: '免费开源的直播和录屏软件，支持多场景切换、窗口捕获和摄像头画面；首次打开有自动配置向导。',
          noteEn: 'Free open-source streaming and screen-recording app with scenes, window capture and webcam support; it starts with a setup wizard.',
          licenseZh: 'GPL-2.0 开源', licenseEn: 'GPL-2.0 open source',
          paths: [
              '%ProgramFiles%\\obs-studio\\bin\\64bit\\obs64.exe',
              '%ProgramFiles(x86)%\\obs-studio\\bin\\64bit\\obs64.exe',
          ],
      },
      rufus: {
          nameZh: 'Rufus', nameEn: 'Rufus',
          wingetId: 'Rufus.Rufus', officialUrl: 'https://rufus.ie/',
          sizeZh: '约 2 MB', sizeEn: 'about 2 MB',
          noteZh: '免费开源的 U 盘启动盘制作工具，可把 Windows 或 Linux 安装镜像写进 U 盘。',
          noteEn: 'Free open-source tool for writing Windows or Linux installer images to a bootable USB drive.',
          licenseZh: 'GPL-3.0 开源', licenseEn: 'GPL-3.0 open source',
          riskZh: '制作启动盘会清空所选 U 盘里的全部数据，请先备份；操作前一定确认选中的是 U 盘而不是移动硬盘。',
          riskEn: 'Making a bootable USB erases everything on the selected drive; back it up first and double-check the target drive.',
          paths: [
              '%LOCALAPPDATA%\\Microsoft\\WinGet\\Links\\rufus.exe',
              '%ProgramFiles%\\Rufus\\rufus.exe',
          ],
      },
      pdf24: {
          nameZh: 'PDF24 Creator', nameEn: 'PDF24 Creator',
          wingetId: 'geeksoftwareGmbH.PDF24Creator', officialUrl: 'https://www.pdf24.org/zh/',
          sizeZh: '约 500 MB', sizeEn: 'about 500 MB',
          noteZh: '免费离线 PDF 工具箱，可合并、拆分、压缩、编辑 PDF，也能识别扫描件文字；安装包偏大。',
          noteEn: 'Free offline PDF toolbox for merging, splitting, compressing, editing and OCR; the installer is fairly large.',
          licenseZh: '免费使用（闭源）', licenseEn: 'Free to use (proprietary)',
          paths: [
              '%ProgramFiles%\\PDF24 Creator\\pdf24.exe',
              '%ProgramFiles(x86)%\\PDF24 Creator\\pdf24.exe',
          ],
      },
      upscayl: {
          nameZh: 'Upscayl', nameEn: 'Upscayl',
          wingetId: 'Upscayl.Upscayl', officialUrl: 'https://upscayl.org/',
          sizeZh: '约 250 MB', sizeEn: 'about 250 MB',
          noteZh: '免费开源的图片超分修复工具，可把小图、模糊图放大变清晰；有独立显卡时效果和速度更好。',
          noteEn: 'Free open-source image upscaler for enlarging small or blurry images; a dedicated GPU improves speed and quality.',
          licenseZh: 'AGPL-3.0 开源', licenseEn: 'AGPL-3.0 open source',
          paths: ['%LOCALAPPDATA%\\Programs\\Upscayl\\Upscayl.exe'],
      },
      calibre: {
          nameZh: 'Calibre', nameEn: 'Calibre',
          wingetId: 'calibre.calibre', officialUrl: 'https://calibre-ebook.com/',
          sizeZh: '约 290 MB', sizeEn: 'about 290 MB',
          noteZh: '免费开源的电子书管理与格式转换工具，支持 EPUB、MOBI、AZW3 等格式和电子书阅读器传输。',
          noteEn: 'Free open-source e-book manager and converter supporting EPUB, MOBI, AZW3 and e-reader transfer.',
          licenseZh: 'GPL-3.0 开源', licenseEn: 'GPL-3.0 open source',
          paths: [
              '%ProgramFiles%\\Calibre2\\calibre.exe',
              '%ProgramFiles(x86)%\\Calibre2\\calibre.exe',
          ],
      },
      virtualbox: {
          nameZh: 'Oracle VirtualBox', nameEn: 'Oracle VirtualBox',
          wingetId: 'Oracle.VirtualBox', officialUrl: 'https://www.virtualbox.org/',
          sizeZh: '约 180 MB', sizeEn: 'about 180 MB',
          noteZh: '免费开源的虚拟机软件，可在一台电脑里运行另一个 Windows 或 Linux 系统。',
          noteEn: 'Free open-source virtual machine software for running another Windows or Linux system on one PC.',
          licenseZh: 'GPL-3.0 开源', licenseEn: 'GPL-3.0 open source',
          riskZh: '需要电脑开启 CPU 虚拟化；安装过程中可能弹出安装网卡驱动和 USB 驱动的确认框，请按提示允许。',
          riskEn: 'Requires CPU virtualization; the installer may ask to install network and USB drivers — allow them if prompted.',
          paths: ['%ProgramFiles%\\Oracle\\VirtualBox\\VirtualBox.exe'],
      },
      freefilesync: {
          nameZh: 'FreeFileSync', nameEn: 'FreeFileSync',
          wingetId: null, officialUrl: 'https://freefilesync.org/',
          direct: {
              version: '14.14',
              url: 'https://freefilesync.org/download/FreeFileSync_14.14_Windows_Setup.exe',
              sha256: 'de2b5a8deb37322d5771f133f7c8683c0442752ea00ebb004c6484bfe8a07bde',
              size: 22498616, fileName: 'FreeFileSync_14.14_Windows_Setup.exe', interactive: true,
          },
          sizeZh: '约 22 MB', sizeEn: 'about 22 MB',
          noteZh: '免费开源的文件夹同步和备份工具，会先比较两边差异，再按你选择的方向同步。',
          noteEn: 'Free open-source folder sync and backup tool that compares both sides before syncing in the direction you choose.',
          licenseZh: 'GPL-3.0 开源', licenseEn: 'GPL-3.0 open source',
          riskZh: '同步前请看清方向：镜像同步会删除目标文件夹里多出来的文件，第一次使用建议先备份重要资料。',
          riskEn: 'Check the sync direction first: mirror mode can delete extra files on the target side, so back up important data before the first run.',
          paths: [
              '%ProgramFiles%\\FreeFileSync\\FreeFileSync.exe',
              '%ProgramFiles(x86)%\\FreeFileSync\\FreeFileSync.exe',
          ],
      },
      recuva: {
          nameZh: 'Recuva', nameEn: 'Recuva',
          wingetId: 'Piriform.Recuva', officialUrl: 'https://www.ccleaner.com/recuva',
          sizeZh: '约 25 MB', sizeEn: 'about 25 MB',
          noteZh: '免费的文件恢复工具，可尝试找回误删的文档、照片和 U 盘文件。',
          noteEn: 'Free file recovery tool for attempting to restore accidentally deleted documents, photos and USB files.',
          licenseZh: '免费使用（闭源）', licenseEn: 'Free to use (proprietary)',
          riskZh: '发现误删后请立刻停止往原盘写入数据；恢复成功率取决于磁盘情况，不能保证一定能找回。',
          riskEn: 'Stop writing to the original drive immediately after deletion; recovery is not guaranteed and depends on the disk state.',
          paths: [
              '%ProgramFiles%\\Piriform\\Recuva\\recuva.exe',
              '%ProgramFiles(x86)%\\Piriform\\Recuva\\recuva.exe',
          ],
      },
  };
  exports.APPS = APPS;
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
      qqmusic: ['QQMusic.exe'],
      'netease-music': ['cloudmusic.exe'],
      'kugou-music': ['KGMusic.exe'],
      'kuwo-music': ['kwmusic.exe'],
      dwgtrueview: ['DWGViewer.exe'],
      imageglass: ['ImageGlass.exe'],
      uvr: ['UVR.exe'],
      balabolka: ['balabolka.exe'],
      buzz: ['Buzz.exe'],
      obs: ['obs64.exe'],
      rufus: ['rufus.exe'],
      pdf24: ['pdf24.exe'],
      upscayl: ['Upscayl.exe'],
      calibre: ['calibre.exe'],
      virtualbox: ['VirtualBox.exe'],
      freefilesync: ['FreeFileSync.exe'],
      recuva: ['recuva.exe'],
  };
  exports.APP_PATHS = APP_PATHS;
  function get(id) {
      return Object.prototype.hasOwnProperty.call(APPS, id) ? APPS[id] : null;
  }
  function appPathsOf(id) {
      return Object.prototype.hasOwnProperty.call(APP_PATHS, id) ? APP_PATHS[id].slice() : [];
  }
  function nameOf(id, lang) {
      const a = get(id);
      if (!a)
          return id || '';
      return lang === 'en' ? a.nameEn : a.nameZh;
  }
  function noteOf(id, lang) {
      const a = get(id);
      if (!a)
          return '';
      return lang === 'en' ? a.noteEn : a.noteZh;
  }
  function licenseOf(id, lang) {
      const a = get(id);
      if (!a)
          return '';
      return (lang === 'en' ? a.licenseEn : a.licenseZh) || '';
  }
  function riskOf(id, lang) {
      const a = get(id);
      if (!a)
          return '';
      return (lang === 'en' ? a.riskEn : a.riskZh) || '';
  }
  function directOf(id) {
      const a = get(id);
      return a && a.direct ? Object.assign({}, a.direct) : null;
  }
  function installModeOf(id) {
      const a = get(id);
      if (!a)
          return null;
      if (a.wingetId)
          return 'winget';
      if (a.direct)
          return 'direct';
      return null;
  }
  function canInstall(id) { return !!installModeOf(id); }
  function all() { return Object.keys(APPS); }

  return exports;
});
