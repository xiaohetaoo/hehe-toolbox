'use strict';
/* 依赖安装页的**纯数据目录**。
 *
 * ============ 为什么单独一份 ============
 * 设置页「依赖安装」要同时管理两类东西：
 *   · 工具箱自己的外部引擎（FFmpeg）；
 *   · 超级拖拽会推荐、也是文件处理常用工具的软件（7-Zip / LibreOffice / WPS…）。
 *
 * 软件名、体积、用途与官网都在这里维护，设置页只负责画卡片和调安装通道。
 * 如果把这些字面量直接写进 settings-panel.js，测试就只能读源码字符串，
 * 而且「依赖清单」会散落在 UI 代码里，新增一项要改三处。
 *
 * ============ 与 app-catalog 的关系 ============
 * 有 appId 的条目，名称/状态/安装能力全部来自 lib/app-catalog.js，
 * 这里不复制软件路径和 wingetId。这样：
 *   · app-catalog 里改了 wingetId，依赖页自动跟着变；
 *   · 不会出现「依赖页说能装、超级拖拽说没这个软件」的两份事实。
 *
 * FFmpeg 不在 app-catalog 里（它不是「用哪个软件打开文件」，而是内部引擎，
 * 由 ipc/media-ffmpeg.js 的 FFMPEG 通道管理），所以它只登记用途与官网。
 */

(function (root, /** @type {any} */ api) {
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  /** @type {any} */
  const g = root;
  if (g) g.DependencyCatalog = api;

  /* required=true 的条目放在「核心依赖」：缺了会让对应工具不可用或降级。
   * required=false 的条目放在「可选增强」：不装也能用，只是体验不同。 */
  const ITEMS = [
    {
      id: 'ffmpeg', kind: 'engine', required: true, icon: 'film',
      nameZh: 'FFmpeg', nameEn: 'FFmpeg',
      sizeZh: '约 59 MB', sizeEn: 'about 59 MB',
      noteZh: '音视频信息、格式转换、视频压制、抽帧、剪辑和录屏共用的引擎。',
      noteEn: 'Shared engine for media info, conversion, compression, frame extraction, trimming and screen recording.',
      officialUrl: 'https://ffmpeg.org/download.html',
    },
    {
      id: 'libreoffice', kind: 'app', appId: 'libreoffice', required: true, icon: 'file-text',
      noteZh: '没有 Microsoft Office 时，用它在 Word / Excel / PPT 与 PDF 之间转换。',
      noteEn: 'Converts Word / Excel / PPT to and from PDF when Microsoft Office is not installed.',
    },
    {
      id: '7zip', kind: 'app', appId: '7zip', required: false, icon: 'archive',
      noteZh: '用 7-Zip 的图形界面查看压缩包内容；解压本身由工具箱内置引擎完成，不装也能解压。',
      noteEn: 'Browse archive contents in the 7-Zip window. Extraction uses the built-in engine, so it works without this app.',
    },
    {
      id: 'bandizip', kind: 'app', appId: 'bandizip', required: false, icon: 'archive',
      noteZh: '图形界面更直观的压缩软件，可用来查看压缩包内容。',
      noteEn: 'An archive tool with a more visual interface for browsing compressed files.',
    },
    {
      id: '360zip', kind: 'app', appId: '360zip', required: false, icon: 'archive',
      noteZh: '国内常用的压缩软件，支持 zip、7z、rar 等常见压缩包。',
      noteEn: 'A widely used archive tool in China; opens zip, 7z, rar and more.',
    },
    {
      id: 'wps', kind: 'app', appId: 'wps', required: false, icon: 'file-text',
      noteZh: '能打开 Word、Excel、PPT 和 PDF，适合已经习惯 WPS 的用户。',
      noteEn: 'Opens Word, Excel, PPT and PDF; a good fit if you already use WPS.',
    },
    {
      id: 'sumatra', kind: 'app', appId: 'sumatra', required: false, icon: 'file',
      noteZh: '轻量的 PDF / 电子书阅读器，打开大文件更快。',
      noteEn: 'A lightweight PDF and e-book reader that opens large files quickly.',
    },
    {
      id: 'potplayer', kind: 'app', appId: 'potplayer', required: false, icon: 'play',
      noteZh: '视频格式支持很全，适合作为超级拖拽的视频打开方式。',
      noteEn: 'Broad video format support; a good default video app for super drop.',
    },
    {
      id: 'honeyview', kind: 'app', appId: 'honeyview', required: false, icon: 'image',
      noteZh: '打开图片很快；官方已停止更新，但仍可正常使用。',
      noteEn: 'Fast image viewer; the vendor has stopped updates, but it still works.',
    },
  ];

  /** 深拷贝一份，调用方排序/过滤不会污染目录。 */
  function clone(item) {
    return Object.assign({}, item);
  }

  /** 全部依赖条目（核心 + 可选）。 */
  api.items = function items() {
    return ITEMS.map(clone);
  };

  /** 核心依赖：缺了会让对应功能不可用或明显降级。 */
  api.core = function core() {
    return ITEMS.filter((x) => x.required).map(clone);
  };

  /** 可选增强：不装也能用，只是打开方式/体验不同。 */
  api.optional = function optional() {
    return ITEMS.filter((x) => !x.required).map(clone);
  };

  /** 只返回有 appId 的条目：这些项可以复用 app-catalog 的检测与安装。 */
  api.appItems = function appItems() {
    return ITEMS.filter((x) => x.appId).map(clone);
  };

  /** 按 id 取一条，找不到返回 null。 */
  api.byId = function byId(id) {
    const found = ITEMS.find((x) => x.id === id);
    return found ? clone(found) : null;
  };

  /** 原始表（只读，测试用；不要在生产代码里改它）。 */
  api._ITEMS = ITEMS;
})(typeof globalThis !== 'undefined' ? globalThis : this, {});
