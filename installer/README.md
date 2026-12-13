# 本地 NSIS 安装包

这份脚本是 `electron-builder --win nsis` 的兜底路径。

## 为什么需要它

electron-builder 的 NSIS 目标会在打包末尾执行一次中间安装器，从里面导出卸载器。本机安全软件会拦截这次执行，报 `ERR_ELECTRON_BUILDER_CANNOT_EXECUTE`，于是 `npm run dist:installer` 永远拿不到最终 Setup。

`installer/installer.nsi` 直接用 NSIS 编译，卸载器由 `WriteUninstaller` 生成，不执行任何中间产物，所以在同样的机器上可以产出安装包。

## 构建

```powershell
# 先确保 dist/win-unpacked 是当前版本
npm run dist
# 再用本地兜底脚本生成 Setup
npm run dist:installer:local
```

输出：`dist/hehe-toolbox-Setup-<version>.exe`。

## 安装行为

- 按当前用户安装到 `%LOCALAPPDATA%\Programs\HeheToolbox`，不需要管理员权限。
- 创建桌面和开始菜单快捷方式。
- 卸载只删除程序目录、快捷方式和注册表项，**不删除** `%APPDATA%` 里的设置、笔记和剪贴板图片；彻底清理请使用应用内“恢复出厂设置”。
- 升级前如果检测到旧版本，会提示先退出正在运行的程序。

## 已知限制

- 安装器没有代码签名。首次运行可能出现 SmartScreen 或杀软提示，需要用户手动允许。
- 本机安全软件会拦截“自动执行安装器”，所以不能在这台机器上完成静默安装到临时目录的自动验收；编译本身是成功的。需要在正常桌面环境双击安装一次，确认安装、启动、卸载三个动作。
- 这个脚本只负责“能生成 Setup”，不替代 CI 里的 electron-builder 正式签名链路；正式发布仍建议在 CI 或关闭拦截的机器上跑 `npm run dist:installer`。
