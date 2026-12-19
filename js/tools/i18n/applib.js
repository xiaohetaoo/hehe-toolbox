/* 工具页文案「applib」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root) {
  'use strict';
  root.ToolI18n.define('applib', {
      '软件目录没有加载成功，请重启后再试。': 'The app catalogue failed to load. Please restart and try again.',
      '正在检测…': 'Checking…',
      '重新检测': 'Check again',
      '搜索软件名…': 'Search apps…',
      '搜索软件名': 'Search apps',
      '软件库': 'App Library',
      '常用软件的安装状态一览。检测只查已知安装路径与注册表，不遍历磁盘；装在自定义目录里的软件可能显示为未安装。':
        'Installation status for everyday apps. Detection only checks known install paths and the registry — it does not scan disks, so apps installed in custom folders may show as missing.',
      '检测中': 'Checking',
      '已就绪': 'Ready',
      '未安装': 'Not installed',
      '官方已停止更新': 'No longer updated by the vendor',
      '一键安装': 'Install',
      '安装通道没有就绪，请到设置 → 依赖安装里操作。':
        'The installer is not available on this page. Use Settings → Dependencies instead.',
      '官网': 'Website',
      '去官网下载': 'Download from vendor',
      '正在检测已安装的软件…': 'Checking installed apps…',
      '没有符合条件的软件。': 'No apps match this filter.',
      '已安装 {ready} / {total}': '{ready} of {total} installed',
      '检测失败：': 'Detection failed: ',
      '检测失败': 'Detection failed',
  });
})(typeof window !== 'undefined' ? window : globalThis);
