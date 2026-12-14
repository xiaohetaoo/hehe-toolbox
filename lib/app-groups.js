'use strict';
/* 软件库的分组表：把 lib/app-catalog.js 里那批软件按「用来干什么」分成六组。
 *
 * ============ 为什么不把 group 写进 app-catalog ============
 * app-catalog 是**检测与打开**用的数据（路径、winget id、官网），
 * 被主进程的 ipc/file-actions.js 直接 require。分组只是「软件库这一页
 * 怎么摆」的展示问题，塞进那份数据会让主进程也背上一份跟它无关的分组，
 * 而且以后想换一种摆法（比如按「已装/未装」）就得改被 require 的数据文件。
 * 单独一个文件还带来一个好处：能在 Node 里断言「软件目录里的每一个
 * 软件都恰好出现在一组里」。
 *
 * ============ 漏分组的后果 ============
 * 软件库页只渲染 GROUPS 里的 appId。新增一个软件却忘了写进任何一组，
 * 它在软件库里就**彻底消失** —— 不报错、不空白，只是少一张卡片，
 * 谁都不会发现。所以 scripts/test-app-groups.js 里有一条：
 * GROUPS 覆盖的 id 必须与 AppCatalog.all() 完全相等（双向）。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    /** @type {any} */
    const g = root;
    g.AppGroups = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* 顺序就是页面上的从上到下：先用得上的排前面。
   * 视频/图片在最前，是因为「拖进来一个文件打不开」是这类软件最常被找的理由。 */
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
  ];

  const OWNER = (function () {
    const map = {};
    for (const g of GROUPS) for (const id of g.apps) map[id] = g.id;
    return map;
  })();

  /** 某个软件属于哪一组；未登记返回 null。 */
  function groupOf(appId) {
    return Object.prototype.hasOwnProperty.call(OWNER, appId) ? OWNER[appId] : null;
  }

  /** 取某一组的分组对象（含 apps），未知 id 返回 null。 */
  function get(groupId) {
    return GROUPS.find((g) => g.id === groupId) || null;
  }

  /** 分组表里登记过的全部 appId（顺带按组内顺序）。 */
  function allAppIds() {
    const out = [];
    for (const g of GROUPS) for (const id of g.apps) out.push(id);
    return out;
  }

  /**
   * 找「该分组但没分」的和「分了但不存在」的 id。
   * 两者都返回，便于测试给出可操作的报错。
   * @param {string[]} catalogIds app-catalog 里的全部 id
   * @returns {{missing:string[], unknown:string[]}}
   */
  function diff(catalogIds) {
    const ids = Array.isArray(catalogIds) ? catalogIds : [];
    const known = new Set(allAppIds());
    return {
      missing: ids.filter((id) => !known.has(id)),
      unknown: allAppIds().filter((id) => ids.indexOf(id) < 0),
    };
  }

  return { GROUPS, get, groupOf, allAppIds, diff };
});