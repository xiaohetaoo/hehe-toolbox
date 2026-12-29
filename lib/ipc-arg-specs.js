"use strict";
/* 全通道 IPC 参数契约（216 个 handle 通道，推送类 5 个通道除外）。
 *
 * ============ 为什么要有这张表 ============
 * 原来 lib/ipc-schemas.js 只给 20 个高危通道写了显式校验，其它通道
 * validateArgs 直接返回 { ok: true } —— 也就是说，任何渲染层脚本
 * （哪怕只是某个被注入的 Markdown 预览）都能往主进程塞任意形状的参数：
 * 超大数组、非有限数字、原型污染键、深层嵌套对象。
 *
 * 这一张表按 CHANNELS 的常量路径登记**每个** handle 通道的形状，
 * 由 lib/ipc-schemas.js 在进入业务 handler 之前统一校验：
 *   · 元数：不允许比声明更多的位置参数（尾部 undefined 忽略）；
 *   · 类型：s 字符串 / n 有限数字 / b 布尔 / o 普通对象 / a 数组 /
 *           x 任意（仍受通用深度、体积、非法键检查约束）；
 *   · 后缀 ? 表示可省略，也接受 null（JS 里调用方常用 null 表示「没有」）；
 *   · 多类型用 | 分隔，例如 n|s 表示数字或字符串。
 *
 * 新增通道时：先在 lib/channels.js 登记，再在这里补一行；
 * 模块加载时会核对覆盖情况，漏登记会直接抛错（测试会第一时间发现）。
 * 这里只约束「参数形状」；业务合法性（路径闸门、白名单、数值范围）
 * 仍由各 handler 与 lib/ipc-schemas.js 里的显式 schema 负责。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.specByChannel = exports.ARG_SPECS = void 0;
const channels_1 = require("./channels");
exports.ARG_SPECS = {
    /* ---- 目录搬家 / 权限 / 链接 ---- */
    'DIR_MOVE.PRECHECK': 'o',
    'DIR_MOVE.MOVE': 'o',
    'ACL_LINKS.ACL_DIAGNOSE': 's',
    'ACL_LINKS.ACL_REPAIR': 'o',
    'ACL_LINKS.LINK_SCAN': 's o?',
    'ACL_LINKS.LINK_REMOVE': 's|a o?',
    'ACL_LINKS.WHO_LOCKS': 'a|s',
    'ACL_LINKS.WHO_LOCKS_DIR': 's',
    'ACL_LINKS.UNLOCK': 'o',
    /* ---- 应用级 ---- */
    'APP.CRASH_CLEAR': '',
    'APP.CRASH_INFO': '',
    'APP.CRASH_READ': 'n?',
    'APP.CRASH_REVEAL': '',
    'APP.GET_AUTOSTART': '',
    'APP.GET_INFO': '',
    'APP.STARTUP_REPORT': '',
    'APP.ENV_HEALTH': '',
    'APP.FACTORY_RESET': 'x',
    'APP.UPDATE_HISTORY': 's?',
    'APP.OPEN_TOOL_WINDOW': 's',
    'APP.SET_ACCENT': 's',
    'APP.SET_AUTOSTART': 'b',
    'APP.SET_HOTKEY': 's',
    'APP.TASK_FEEDBACK': 'o',
    'APP.SET_LANG': 's',
    'APP.SET_THEME': 's',
    'APP.SET_TRAY_ACTIONS': 'a',
    /* ---- 自启 ---- */
    'AUTOSTART.DELETE': 'o b?',
    'AUTOSTART.DISABLED_LIST': '',
    'AUTOSTART.ENABLE': 'o',
    'AUTOSTART.INVENTORY': 's',
    'AUTOSTART.LIST': '',
    /* ---- 剪贴板 ---- */
    'CLIP.READ_IMAGE': '',
    'CLIP.READ_TEXT': '',
    'CLIP.READ_THUMB': 's',
    'CLIP.REMOVE_IMAGES': 's|a',
    'CLIP.SAVE_IMAGE': 's',
    'CLIP.WRITE_IMAGE': 's',
    'CLIP.WRITE_TEXT': 's',
    /* ---- 搜索 / 右键菜单 / 危险能力 ---- */
    'CONTENT.SEARCH': 'o',
    'CTXMENU.CLASSIC': 'b b?',
    'CTXMENU.CLASSIC_STATUS': '',
    'CTXMENU.LIST': '',
    'CTXMENU.TOGGLE': 'o b?',
    'DANGEROUS.LIST': '',
    'DANGEROUS.SET': 's b',
    'DANGEROUS.TOOL_CAPS': '',
    'DIALOG.OPEN': 'o?',
    'DIALOG.SAVE': 'o?',
    /* ---- 环境管理 ---- */
    'ENV.APPLY': 'a|s',
    'ENV.CATALOG': '',
    'ENV.CLEAN': '',
    'ENV.DETECT': 'b?',
    'ENV.INSTALL': 's o?',
    'ENV.OPEN_TERMINAL': 's',
    'ENV.REMOVE': 's',
    'ENV.UNAPPLY': 'a|s',
    /* ---- 命令执行 ---- */
    'EXEC.RUN': 'o',
    'EXEC.STREAM': 'o',
    'JOB.KILL': 's|n',
    'JOB.LIST': '',
    'PROC.LIST': '',
    'PROC.DETAIL': 'n|s',
    'PROC.KILL': 'n|s',
    /* ---- 超级拖拽 / 文件动作 ---- */
    'SUPER.INFO': 's|a o?',
    'SUPER.DETECT': '',
    'SUPER.OPEN': 's s? s?',
    'SUPER.OPEN_WITH_DIALOG': 's',
    'SUPER.INSTALL': 's',
    'SUPER.INSTALL_CANCEL': 's',
    'SUPER.OPEN_APP': 's',
    /* ---- 文件搜索 ---- */
    'SEARCH.ENV': 's',
    'SEARCH.INDEX_STATUS': '',
    'SEARCH.FREE': '',
    'SEARCH.BUILD': 's',
    'SEARCH.QUERY': 'o',
    'SEARCH.ES': 'o',
    'SEARCH.QUICK': 'o',
    /* ---- 文件系统 ---- */
    'FS.COPY_TREE': 's s b?',
    'FS.READ_TEXT': 's',
    'FS.WRITE_TEXT': 's s',
    'FS.READ_FILE_B64': 's n?',
    'FS.READ_RANGE': 's n n',
    'FS.WRITE_FILE_B64': 's s',
    'FS.STAT': 's',
    'FS.STAT_MULTI': 'a|s',
    'FS.EXISTS': 's',
    'FS.LIST': 's',
    'FS.MKDIR': 's',
    'FS.RENAME': 's s b?',
    'FS.TX_RENAME': 'a?',
    'FS.DELETE': 's b?',
    'FS.OPEN_PATH': 's o?',
    'FS.SHOW_ITEM': 's',
    'SHELL.OPEN_URL': 's',
    'FS.UNIQUE_PATH': 's',
    'FS.SCAN_TREE': 's o?',
    'FS.DIR_CHILDREN': 's o?',
    'FS.SCAN_EMPTY_DIRS': 's',
    'FS.DELETE_EMPTY': 'a',
    'FS.SCAN_JUNK': '',
    'FS.CLEAN_JUNK': 'a b?',
    'FS.HASH_FILE_MULTI': 's a?',
    'FS.HASH_TEXT_MULTI': 's a?',
    'FS.ENCRYPT_FILE': 's s s',
    'FS.DECRYPT_FILE': 's s s',
    'FS.SPLIT_FILE': 's n|s s',
    'FS.MERGE_PARTS': 'x s',
    'FS.DEDUPE': 's o?',
    'FS.OWN_DELETE': 's b?',
    'FS.OWN_RENAME': 's s',
    'ZIP.COMPRESS': 'a|s s',
    'ZIP.EXTRACT': 's s',
    /* ---- 媒体 / FFmpeg ---- */
    'FFMPEG.STATUS': '',
    'FFMPEG.HW_PROBE': '',
    'FFMPEG.PICK': '',
    'FFMPEG.DOWNLOAD': 's s?',
    'FFMPEG.REMOVE': '',
    'FFMPEG.PROBE': 's',
    'FFMPEG.CONVERT': 'o',
    'FFMPEG.PRESS': 'o',
    'FFMPEG.FRAMES': 'o',
    'FFMPEG.TRIM': 'o',
    'FFMPEG.AUDIO_CUT': 'o',
    'TARGET.COMPRESS_AV': 'o',
    'TARGET.PLAN_IMAGE': 'o',
    'TARGET.EVAL_IMAGE': 'o',
    'REC.AUDIO_DEVICES': '',
    'REC.START': 'o',
    'REC.PAUSE': '',
    'REC.RESUME': '',
    'REC.STOP': 'b?',
    /* ---- 网络 / 局域网 ---- */
    'NET.INTERFACES': '',
    'NET.FLUSH_DNS': '',
    'NET.PUBLIC_IP': '',
    'NET.TCP_TEST': 's n|s n?',
    'LAN.SCAN': 'o?',
    'NET.SCAN': 's a|s o?',
    'NET.HTTP': 'o',
    'NET.SPEEDTEST': 'o?',
    /* ---- Office / 计划任务 / 压缩 ---- */
    'OFFICE.STATUS': '',
    'OFFICE.CONVERT': 'o',
    'SCHED.LIST': '',
    'SCHED.ADD': 'o',
    'SCHED.REMOVE': 's|n',
    'SCHED.ONCE_LIST': '',
    'SCHED.ONCE_ADD': 'o',
    'SCHED.ONCE_REMOVE': 's|n',
    'SEVEN.STATUS': '',
    'SEVEN.COMPRESS': 'o',
    'SEVEN.EXTRACT': 'o',
    'SEVEN.LIST': 'o',
    /* ---- 截图贴图 / 静态服务器 ---- */
    'SNIP.START': 's',
    'SNIP.FINISH': 'o',
    'SNIP.PIN_CLIPBOARD': '',
    'SERVER.START': 's n|s',
    'SERVER.STOP': '',
    'SERVER.STATUS': '',
    /* ---- 系统信息 / 还原点 / 自启 / hosts ---- */
    'SYS.DISK_HEALTH': 'b?',
    'SYS.HW_INFO': 'b?',
    'SYS.POWER': 's',
    'SYS.RESTORE_LIST': 's',
    'SYS.RESTORE_STORAGE': 's',
    'SYS.RESTORE_CREATE': 's',
    'SYS.RESTORE_ENABLE': '',
    'SYS.RESTORE_DELETE': 's',
    'SYS.RECYCLE_EMPTY': '',
    'SYS.BATTERY_DETAIL': '',
    'HOSTS.READ': '',
    'HOSTS.WRITE': 's',
    'HOSTS.BACKUP': '',
    'HOSTS.BACKUPS': '',
    'HOSTS.RESTORE': 's',
    /* ---- 小工具：屏幕 / 剪贴板 / 农历 / 二维码 ---- */
    'SCREEN.CURSOR': '',
    'SCREEN.CAPTURE': '',
    'LUNAR.S2L': 'n|s n|s n|s',
    'LUNAR.MONTH': 'n|s n|s',
    'LUNAR.L2S': 'n|s n|s n|s b',
    'QR.GENERATE': 's o?',
    /* ---- 文本 / 音频 ---- */
    'TEXT.DETECT_ENCODING': 'x o?',
    'TEXT.CAN_REENCODE': 's s',
    'NOTES.PDF': 'o',
    'TTS.VOICES': 's',
    'TTS.SPEAK': 'o',
    'TTS.WAV': 'o',
    /* ---- 系统服务 / 电源 / WIFI / 窗口管理 ---- */
    'SVC.LIST': '',
    'SVC.ACTION': 's s',
    'POWER.LIST': '',
    'POWER.SET': 's',
    'WIFI.PROFILES': '',
    'WIFI.KEY': 's',
    'WINMGR.LIST': 's',
    'WINMGR.TOPMOST': 'n|s b',
    'WINMGR.BOTTOM': 'n|s',
    'WINMGR.OPACITY': 'n|s n',
    'WINMGR.PLACE': 'n|s n n n n',
    'WIN.RULER': 's',
    'WIN.RULER_CLOSE': '',
    'WIN.RULER_MOVE': 'n n',
    'WIN.RULER_RESIZE': 'n n s',
    'WIN.PIN_MOVE': 's|n n n',
    'WIN.PIN_RESIZE': 's|n n n',
    'WIN.PIN_CLOSE': 's|n',
    'WIN.MINIMIZE': '',
    'WIN.MAXIMIZE': '',
    'WIN.CLOSE': '',
    'WIN.THUMBNAIL': 'o',
    /* ---- 更新 / 主进程内部 ---- */
    'UPDATE.CHECK': 'o?',
    'UPDATE.AUTO_STATE': '',
    'UPDATE.INSTALL_NOW': '',
    'UPDATE.APPLY': 'o?',
    'UPDATE.CLEANUP': '',
    'UPDATE.MARK_PENDING': 's',
    'NET.DOWNLOAD': 'o',
    /* ---- 启动快照 / 设置存储 / 主进程注册表 ---- */
    'BOOT.SNAPSHOT': '',
    'STORE.GET': 's? x?',
    'STORE.HEALTH': '',
    'STORE.SET': 's x',
};
/* CHANNELS 的常量路径 → 真实通道名（与 lib/channels.js 同源，不手抄）。 */
const flat = (0, channels_1.flatten)(channels_1.CHANNELS);
const pushOnlyPaths = new Set(channels_1.PUSH_ONLY);
exports.specByChannel = Object.create(null);
const missingPaths = [];
for (const constPath of Object.keys(flat)) {
    if (pushOnlyPaths.has(constPath))
        continue;
    const ch = flat[constPath];
    const raw = exports.ARG_SPECS[constPath];
    if (raw === undefined) {
        missingPaths.push(constPath);
        continue;
    }
    exports.specByChannel[ch] = parseSpec(raw, constPath);
}
if (missingPaths.length) {
    throw new Error('IPC 参数契约缺少通道：' + missingPaths.join(', '));
}
const extraPaths = Object.keys(exports.ARG_SPECS).filter((k) => !Object.prototype.hasOwnProperty.call(flat, k));
if (extraPaths.length) {
    throw new Error('IPC 参数契约包含未知通道：' + extraPaths.join(', '));
}
function parseSpec(raw, constPath) {
    const tokens = String(raw).trim() ? String(raw).trim().split(/\s+/) : [];
    return tokens.map((tok) => {
        const optional = tok.endsWith('?');
        const body = optional ? tok.slice(0, -1) : tok;
        const types = body.split('|');
        for (const t of types) {
            if (!'snboax'.includes(t) || t.length !== 1) {
                throw new Error('IPC 参数契约类型非法：' + constPath + ' → ' + tok);
            }
        }
        return { types, optional };
    });
}
