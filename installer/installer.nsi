; 核核工具箱 本地 NSIS 安装包
;
; 为什么需要这份脚本：
; electron-builder 的 nsis 目标会先生成一个中间安装器，再执行它导出卸载器。
; 本机安全软件会拦截这一步（ERR_ELECTRON_BUILDER_CANNOT_EXECUTE），导致
; dist:installer 无法产出 Setup。这个脚本直接用 makensis 编译，不执行任何
; 中间安装器，因此可以在本机完成打包。
;
; 设计约束：
; · 全程 per-user（HKCU + %LOCALAPPDATA%），不请求管理员权限；
; · 只覆盖程序目录，不碰 %APPDATA% 里的用户数据；
; · 卸载器由 NSIS 的 WriteUninstaller 生成，不依赖外部工具；
; · 安装目录固定为 ASCII 路径，避免中文路径在旧版 NSIS 下出问题。

Unicode true
!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "0.0.0"
!endif
!ifndef SOURCE_DIR
  !error "SOURCE_DIR 未定义"
!endif
!ifndef OUTPUT_FILE
  !error "OUTPUT_FILE 未定义"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "..\assets\icon.ico"
!endif

!define APP_NAME "核核工具箱"
!define APP_EXE "核核工具箱.exe"
!define APP_PUBLISHER "小核桃"
!define APP_REG "Software\HeheToolbox"
!define APP_UNINSTALL_REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\HeheToolbox"

Name "${APP_NAME}"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\HeheToolbox"
InstallDirRegKey HKCU "${APP_REG}" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 64
BrandingText "${APP_NAME} ${APP_VERSION}"

VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "LegalCopyright" "Copyright © ${APP_PUBLISHER}"
VIAddVersionKey "FileDescription" "${APP_NAME} 安装程序"

!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装 ${APP_NAME} ${APP_VERSION}"
!define MUI_WELCOMEPAGE_TEXT "这个向导会引导你完成 ${APP_NAME} 的安装。$\r$\n$\r$\n安装到当前用户目录，不需要管理员权限；你的设置和笔记不会被删除。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "立即启动 ${APP_NAME}"
!define MUI_FINISHPAGE_LINK "查看发行说明"
!define MUI_FINISHPAGE_LINK_LOCATION "https://github.com/xiaohetaoo/hehe-toolbox/releases"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "SimpChinese"

; 语言字符串覆盖：MUI 默认中文文案里“卸载”前的提示足够清楚，这里只改
; 安装程序标题，避免和产品名混在一起。
LangString ^SetupCaption ${LANG_SIMPCHINESE} "${APP_NAME} ${APP_VERSION} 安装程序"
LangString ^UninstallCaption ${LANG_SIMPCHINESE} "卸载 ${APP_NAME}"

Section "主程序（必需）" SEC_MAIN
  SectionIn RO
  SetShellVarContext current

  ; 升级前提示退出旧版本：exe 被占用时 File 会失败，提前说清楚比装到一半报错好。
  IfFileExists "$INSTDIR\${APP_EXE}" 0 +3
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "检测到已安装的 ${APP_NAME}。$\r$\n$\r$\n如果它正在运行，请先退出，再点“确定”继续。" IDOK +2
    Abort

  SetOutPath "$INSTDIR"
  File /r "${SOURCE_DIR}\*.*"

  WriteUninstaller "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "${APP_REG}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${APP_UNINSTALL_REG}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${APP_UNINSTALL_REG}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${APP_UNINSTALL_REG}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${APP_UNINSTALL_REG}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${APP_UNINSTALL_REG}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APP_UNINSTALL_REG}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${APP_UNINSTALL_REG}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${APP_UNINSTALL_REG}" "NoModify" 1
  WriteRegDWORD HKCU "${APP_UNINSTALL_REG}" "NoRepair" 1
  ; 控制面板「大小」按解包后的实际体积填（约 396 MB），不要写压缩包体积。
  WriteRegDWORD HKCU "${APP_UNINSTALL_REG}" "EstimatedSize" 396000
SectionEnd

Section "桌面快捷方式" SEC_DESKTOP
  SetShellVarContext current
  CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
SectionEnd

Section "开始菜单快捷方式" SEC_START
  SetShellVarContext current
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortCut "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe"
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_MAIN} "核核工具箱主程序和运行所需文件。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_DESKTOP} "在桌面创建快捷方式。"
  !insertmacro MUI_DESCRIPTION_TEXT ${SEC_START} "在开始菜单创建程序入口和卸载入口。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  SetShellVarContext current

  ; 只删除安装目录、快捷方式和注册表项；%APPDATA% 里的用户数据保留，
  ; 需要彻底清理请使用应用内“恢复出厂设置”。
  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\卸载 ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"

  DeleteRegKey HKCU "${APP_UNINSTALL_REG}"
  DeleteRegKey HKCU "${APP_REG}"

  RMDir /r "$INSTDIR"
SectionEnd
