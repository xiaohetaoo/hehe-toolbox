'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["AppGroups"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.GROUPS = void 0;
  exports.groupOf = groupOf;
  exports.get = get;
  exports.allAppIds = allAppIds;
  exports.diff = diff;
  const GROUPS = [
      {
          id: 'video', zh: '视频播放', en: 'Video', icon: 'film',
          descZh: '拖进来一个视频打不开时，先看这里。',
          descEn: 'When a video will not open, start here.',
          apps: ['potplayer', 'vlc', 'wmp'],
      },
      {
          id: 'image', zh: '图片查看', en: 'Images', icon: 'image',
          descZh: '看图片、看新格式（HEIC、AVIF）。',
          descEn: 'View images, including newer formats such as HEIC and AVIF.',
          apps: ['honeyview', 'photos', 'imageglass'],
      },
      {
          id: 'audio', zh: '音乐播放', en: 'Music', icon: 'music',
          descZh: '听本地音乐，或打开音乐平台的加密音频。',
          descEn: 'Play local music or open encrypted audio from music platforms.',
          apps: ['qqmusic', 'netease-music', 'kugou-music', 'kuwo-music'],
      },
      {
          id: 'doc', zh: '文档与 PDF', en: 'Documents & PDF', icon: 'file-text',
          descZh: 'Word / Excel / PPT / PDF：装一个能打开的就够用。',
          descEn: 'Word, Excel, PPT and PDF — one working viewer is enough.',
          apps: ['wps', 'libreoffice', 'office-word', 'office-excel', 'office-powerpoint', 'sumatra', 'edge'],
      },
      {
          id: 'archive', zh: '压缩解压', en: 'Archives', icon: 'archive',
          descZh: 'zip / 7z / rar 都能解；选一个顺手的就行。',
          descEn: 'Handles zip, 7z and rar — pick whichever feels right.',
          apps: ['7zip', 'bandizip', '360zip'],
      },
      {
          id: 'dev', zh: '编辑与开发', en: 'Editing & Dev', icon: 'code',
          descZh: '改配置、看代码、写脚本。',
          descEn: 'Edit configs, read code, write scripts.',
          apps: ['notepad', 'vscode'],
      },
      {
          id: 'system', zh: '系统工具', en: 'System', icon: 'cpu',
          descZh: '文件管理器、字体预览、3D 与图纸查看器。',
          descEn: 'File manager, font preview, 3D and drawing viewers.',
          apps: ['explorer', 'fontview', 'three-d-viewer', 'dwgtrueview'],
      },
      {
          id: 'create', zh: '创作与 AI', en: 'Create & AI', icon: 'wand',
          descZh: '人声分离、文字朗读、语音转文字、直播录屏和图片超分。',
          descEn: 'Vocal removal, text-to-speech, transcription, streaming and image upscaling.',
          apps: ['uvr', 'balabolka', 'buzz', 'obs', 'upscayl'],
      },
      {
          id: 'productivity', zh: '系统与效率', en: 'System & Productivity', icon: 'shield',
          descZh: 'PDF 编辑、电子书、启动盘、虚拟机、同步备份和文件恢复。',
          descEn: 'PDF editing, e-books, bootable USB, virtual machines, sync and recovery.',
          apps: ['pdf24', 'calibre', 'rufus', 'virtualbox', 'freefilesync', 'recuva'],
      },
  ];
  exports.GROUPS = GROUPS;
  const OWNER = (function () {
      const map = {};
      for (const grp of GROUPS)
          for (const id of grp.apps)
              map[id] = grp.id;
      return map;
  })();
  function groupOf(appId) {
      return Object.prototype.hasOwnProperty.call(OWNER, appId) ? OWNER[appId] : null;
  }
  function get(groupId) {
      return GROUPS.find((grp) => grp.id === groupId) || null;
  }
  function allAppIds() {
      const out = [];
      for (const grp of GROUPS)
          for (const id of grp.apps)
              out.push(id);
      return out;
  }
  function diff(catalogIds) {
      const ids = Array.isArray(catalogIds) ? catalogIds : [];
      const known = new Set(allAppIds());
      return { missing: ids.filter((id) => !known.has(id)), unknown: allAppIds().filter((id) => ids.indexOf(id) < 0) };
  }

  return exports;
});
