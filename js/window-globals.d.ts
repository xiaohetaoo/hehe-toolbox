/* 渲染层全局对象的类型补充。
 *
 * js/ 下的脚本是浏览器 <script> 加载的 IIFE，不是 ES module：它们通过
 * window.api / window.ui / window.Channels 等共享能力。tsc 的 DOM lib
 * 不知道这些自定义属性，会把每一次访问都报成 TS2339；类型棘轮就会把
 * 「新增一个正常使用全局能力的页面」误判成新增错误。
 *
 * 这里只声明实际存在的桥接对象，不用 `[key: string]: any` 一把抓，
 * 这样拼错属性名仍然能暴露出来。
 */
interface Window {
  api: any;
  ui: any;
  i18n: any;
  Channels: any;
  Registry: any;
  AppCatalog: any;
  OpenCheck: any;
  FileKind: any;
  /* 全局拖拽路由（js/drop-open.js）：压缩工具页要在两个入口之间分流
   * 待处理文件，需要直接调用它暴露的 takePending。 */
  DropOpen: any;
  /* 压缩包工具（js/tools/archive-tools.js）：ZIP 页与 7z 页共用的拖拽分流器。 */
  ArchiveTools: any;
  SuperDrop: any;
  pdfjsLib: any;
  /* 启动快照清洗（js/boot-apply.js）：app.js 只通过它写回状态。 */
  BootApply: any;
  /* 偏好缓存（app.js 内定义）：启动快照落地与广播对齐都用。 */
  Prefs: any;
  /* 卡片右键菜单（lib/card-menu.js）：启动快照直接替换隐藏列表。 */
  CardMenu: any;
}

/* 工具页的双语取词函数：由 js/tools/i18n.js 挂到全局。
 * 这里声明成函数，工具页里直接写 TT('opencheck', '中文原文') 才有类型；
 * 参数保持宽松，避免为每个域单独生成类型。 */
declare function TT(domain: string, zh: string, vars?: Record<string, any>): string;
