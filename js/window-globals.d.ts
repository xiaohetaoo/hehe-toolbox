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
  AppCatalog: any;
  SuperDrop: any;
  pdfjsLib: any;
}
