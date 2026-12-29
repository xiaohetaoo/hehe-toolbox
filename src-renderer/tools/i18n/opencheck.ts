/* 工具页文案「opencheck」域：由 js/tools/i18n.js 在英文模式打开对应工具时按需加载。
 * 中文原文 → 英文；中文模式直接返回调用点字面量，不会加载本文件。 */
(function (root: ToolI18nChunkRoot) {
  'use strict';
  root.ToolI18n.define('opencheck', {
      '常见格式打开检查': 'Open Format Check',
      '检查这台电脑有没有能打开常见格式的软件，并告诉你超级拖拽会怎么处理。':
        'Checks whether this PC has software for common formats and explains what Super Drop will do.',
      '推荐软件没装时，会先用已装的备选；再没有，能一键安装的提示安装，不能安装的交给系统默认程序或官网。':
        'If the recommended app is missing, Super Drop uses an installed alternative first. If there is none, it offers a one-click install when available; otherwise it falls back to the system default or the official website.',
      '这里只检查推荐软件，不会自动安装或打开任何文件；电脑里其他能打开该格式的程序不会列出。':
        'Only recommended apps are checked. Nothing is installed or opened automatically, and other apps that can open the format are not listed.',
      '正在检查这台电脑上的常见软件…': 'Checking the common apps on this PC…',
      '检查完成。': 'Check complete.',
      '检查失败：{e}': 'Check failed: {e}',
      '复制失败：{e}': 'Copy failed: {e}',
      '重新检查': 'Check again',
      '复制报告': 'Copy report',
      '检查结果': 'Results',
      '可直接打开': 'Ready',
      '系统默认': 'System default',
      '建议安装': 'Install suggested',
      '需手动安装': 'Manual install',
      '需手动处理': 'Manual action',
      '已就绪': 'Ready',
      '未识别': 'Unknown',
      '需重新选择': 'Choose again',
      '可直接解压': 'Extracts directly',
      '拖入后会用内置解压直接展开，不需要安装 7-Zip；需要图形界面时再考虑安装压缩软件':
        'Dropping it extracts the archive with the built-in engine; 7-Zip is not required. Install an archive app only if you want a graphical interface',
      '之前选择的程序已经不在了，拖入后需要在「打开方式」里重新选择':
        'The program you chose earlier is gone. Choose another one in “Open with” when you drop the file',
      '全部就绪：常见格式都能直接打开。':
        'All set: every common format can be opened directly.',
      '有 {n} 种格式需要额外确认或安装，下面已经标出来了。':
        'Formats needing extra confirmation or installation: {n}. They are marked below.',
      '最后检查：{time}': 'Last checked: {time}',
      '会直接用 {app} 打开': 'Super Drop will open it with {app}',
      '会优先用已安装的 {app} 打开': 'Super Drop will use the installed {app}',
      '会优先用系统自带的 {app} 打开': 'Super Drop will use the built-in {app}',
      '没有检测到专用软件；拖入后会交给系统默认程序':
        'No dedicated app found; Super Drop will use the system default',
      '没有检测到；拖入后会提示安装 {app}':
        'Not found; Super Drop will offer to install {app}',
      '没有检测到；拖入后会打开 {app} 官网':
        'Not found; Super Drop will open the {app} website',
      '没有找到对应的打开方式': 'No matching way to open this format',
      '官网': 'Website',
      '文档': 'Documents',
      '图片': 'Images',
      '音视频': 'Audio & video',
      '压缩包': 'Archives',
      '文本与代码': 'Text & code',
      '电子书': 'E-books',
  });
})((typeof window !== 'undefined' ? window : globalThis) as unknown as ToolI18nChunkRoot);
