'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["DependencyCatalog"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports._ITEMS = void 0;
  exports.items = items;
  exports.core = core;
  exports.optional = optional;
  exports.appItems = appItems;
  exports.byId = byId;
  exports._ITEMS = [
      { id: 'ffmpeg', kind: 'engine', required: true, icon: 'film', nameZh: 'FFmpeg', nameEn: 'FFmpeg', sizeZh: '约 59 MB', sizeEn: 'about 59 MB', noteZh: '音视频信息、格式转换、视频压制、抽帧、剪辑和录屏共用的引擎。', noteEn: 'Shared engine for media info, conversion, compression, frame extraction, trimming and screen recording.', officialUrl: 'https://ffmpeg.org/download.html' },
      { id: 'libreoffice', kind: 'app', appId: 'libreoffice', required: true, icon: 'file-text', noteZh: '没有 Microsoft Office 时，用它在 Word / Excel / PPT 与 PDF 之间转换。', noteEn: 'Converts Word / Excel / PPT to and from PDF when Microsoft Office is not installed.' },
      { id: '7zip', kind: 'app', appId: '7zip', required: false, icon: 'archive', noteZh: '用 7-Zip 的图形界面查看压缩包内容；解压本身由工具箱内置引擎完成，不装也能解压。', noteEn: 'Browse archive contents in the 7-Zip window. Extraction uses the built-in engine, so it works without this app.' },
      { id: 'bandizip', kind: 'app', appId: 'bandizip', required: false, icon: 'archive', noteZh: '图形界面更直观的压缩软件，可用来查看压缩包内容。', noteEn: 'An archive tool with a more visual interface for browsing compressed files.' },
      { id: '360zip', kind: 'app', appId: '360zip', required: false, icon: 'archive', noteZh: '国内常用的压缩软件，支持 zip、7z、rar 等常见压缩包。', noteEn: 'A widely used archive tool in China; opens zip, 7z, rar and more.' },
      { id: 'wps', kind: 'app', appId: 'wps', required: false, icon: 'file-text', noteZh: '能打开 Word、Excel、PPT 和 PDF，适合已经习惯 WPS 的用户。', noteEn: 'Opens Word, Excel, PPT and PDF; a good fit if you already use WPS.' },
      { id: 'sumatra', kind: 'app', appId: 'sumatra', required: false, icon: 'file', noteZh: '轻量的 PDF / 电子书阅读器，打开大文件更快。', noteEn: 'A lightweight PDF and e-book reader that opens large files quickly.' },
      { id: 'potplayer', kind: 'app', appId: 'potplayer', required: false, icon: 'play', noteZh: '视频格式支持很全，适合作为超级拖拽的视频打开方式。', noteEn: 'Broad video format support; a good default video app for super drop.' },
      { id: 'honeyview', kind: 'app', appId: 'honeyview', required: false, icon: 'image', noteZh: '打开图片很快；官方已停止更新，但仍可正常使用。', noteEn: 'Fast image viewer; the vendor has stopped updates, but it still works.' },
  ];
  function clone(item) { return Object.assign({}, item); }
  function items() { return exports._ITEMS.map(clone); }
  function core() { return exports._ITEMS.filter((x) => x.required).map(clone); }
  function optional() { return exports._ITEMS.filter((x) => !x.required).map(clone); }
  function appItems() { return exports._ITEMS.filter((x) => x.appId).map(clone); }
  function byId(id) { const found = exports._ITEMS.find((x) => x.id === id); return found ? clone(found) : null; }

  return exports;
});
