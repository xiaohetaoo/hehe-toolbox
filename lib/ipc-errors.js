"use strict";
/* IPC 统一错误码、双语提示与错误脱敏。
 *
 * 所有跨进程错误响应都走这里的同一张表：稳定错误码 + 可翻译中文/英文提示 +
 * 建议操作。页面拿到的错误不再直接透传内部路径、命令行或堆栈。 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.IPC_ERROR_CODES = void 0;
exports.isKnownIpcCode = isKnownIpcCode;
exports.sanitizeMessage = sanitizeMessage;
exports.makeFailure = makeFailure;
exports.toFailure = toFailure;
const ENTRIES = {
    BAD_ARGS: {
        zh: '参数不符合要求', en: 'The request is not valid',
        adviceZh: '请刷新页面后重试；若仍失败，请从应用窗口正常操作该功能',
        adviceEn: 'Refresh the page and try again; if it still fails, use the feature from the app window',
    },
    UNTRUSTED_SENDER: {
        zh: '拒绝来自非应用页面的调用', en: 'The request came from an untrusted page',
        adviceZh: '请从应用窗口使用该功能', adviceEn: 'Use this feature from the app window',
    },
    CAP_DENIED: {
        zh: '该功能还没有开启', en: 'This feature is turned off',
        adviceZh: '请到「设置 → 高危功能」中开启后再试', adviceEn: 'Turn it on under Settings → High-risk features and try again',
    },
    CHANNEL_DENIED: {
        zh: '未授权的功能调用', en: 'This IPC channel is not allowed',
        adviceZh: '请从应用窗口正常操作该功能', adviceEn: 'Use the feature from the app window',
    },
    IPC_INTERNAL: {
        zh: '操作没有成功完成', en: 'The operation did not complete',
        adviceZh: '请稍后重试；若问题持续，可查看应用日志排查', adviceEn: 'Try again shortly; if it persists, check the app logs',
    },
    UNKNOWN: {
        zh: '操作没有成功完成', en: 'The operation did not complete',
        adviceZh: '请稍后重试；若问题持续，可查看应用日志排查', adviceEn: 'Try again shortly; if it persists, check the app logs',
    },
    DISK_FULL: {
        zh: '目标磁盘空间不够了', en: 'The target disk is full',
        adviceZh: '清理一些文件，或换一个输出目录', adviceEn: 'Free up some space or choose a different output folder',
    },
    NO_SPACE: {
        zh: '目标磁盘空间不够了', en: 'The target disk is full',
        adviceZh: '清理一些文件，或换一个输出目录', adviceEn: 'Free up some space or choose a different output folder',
    },
    PERMISSION: {
        zh: '没有权限完成这次操作', en: 'You do not have permission for this',
        adviceZh: '换到有写入权限的目录，或以管理员身份运行', adviceEn: 'Use a writable folder, or run as administrator',
    },
    ACCESS_DENIED: {
        zh: '系统拒绝了这次操作', en: 'Windows denied this operation',
        adviceZh: '可能是文件正被占用，或需要管理员权限，请先确认占用情况后重试',
        adviceEn: 'The file may be in use or administrator rights may be needed; check and try again',
    },
    PRIVILEGE_REQUIRED: {
        zh: '这个操作需要管理员权限', en: 'This needs administrator rights',
        adviceZh: '关闭本程序，右键选择「以管理员身份运行」后重试',
        adviceEn: 'Close the app, then right-click and choose "Run as administrator"',
    },
    FILE_LOCKED: {
        zh: '这个文件正被其他程序占用', en: 'Another program is using this file',
        adviceZh: '关掉正在使用它的程序，或用「文件占用解锁」查出是谁',
        adviceEn: 'Close the program using it, or use File Unlock to find out which one',
    },
    FILE_IN_USE: {
        zh: '这个文件正被其他程序占用', en: 'Another program is using this file',
        adviceZh: '关掉正在使用它的程序，或用「文件占用解锁」查出是谁',
        adviceEn: 'Close the program using it, or use File Unlock to find out which one',
    },
    NOT_FOUND: {
        zh: '找不到这个文件或目录', en: 'The file or folder could not be found',
        adviceZh: '确认路径没有拼错，文件是否已被移动或删除',
        adviceEn: 'Check the path is right and the file has not been moved or deleted',
    },
    FILE_NOT_FOUND: {
        zh: '找不到这个文件或目录', en: 'The file or folder could not be found',
        adviceZh: '确认路径没有拼错，文件是否已被移动或删除',
        adviceEn: 'Check the path is right and the file has not been moved or deleted',
    },
    INVALID_INPUT: {
        zh: '输入的内容不符合要求', en: 'The input is not valid',
        adviceZh: '检查输入格式是否符合该工具的要求', adviceEn: 'Check the input matches what this tool expects',
    },
    ENGINE_MISSING: {
        zh: '还没安装处理所需的引擎', en: 'A required engine is not installed',
        adviceZh: '到「FFmpeg 环境」或相应设置页安装后再试', adviceEn: 'Install it from the FFmpeg page or the relevant settings page',
    },
    TOO_LARGE: {
        zh: '内容太大，超出了允许的范围', en: 'The content exceeds the allowed size',
        adviceZh: '换一个更大的目标体积，或缩短内容', adviceEn: 'Choose a larger target size or shorten the content',
    },
    CANCELLED: {
        zh: '操作已按你的要求停止了', en: 'The operation was stopped as you asked',
        adviceZh: '这是正常的停止，不是出错', adviceEn: 'This is a normal stop, not an error',
    },
    TIMEOUT: {
        zh: '操作超时了', en: 'The operation timed out',
        adviceZh: '稍后重试，或检查外部程序是否正常响应', adviceEn: 'Try again later, or check whether the external program responds',
    },
    CMD_TIMEOUT: {
        zh: '命令执行超时了', en: 'The command timed out',
        adviceZh: '稍后重试，或检查命令与外部程序状态', adviceEn: 'Try again later, or check the command and external program',
    },
    OCR_TIMEOUT: {
        zh: '文字识别超时了', en: 'Text recognition timed out',
        adviceZh: '换一张更小或更清晰的图片后重试', adviceEn: 'Try a smaller or clearer image',
    },
    OCR_CANCELLED: {
        zh: '文字识别已取消', en: 'Text recognition was cancelled',
        adviceZh: '需要时可以重新发起识别', adviceEn: 'Start recognition again when ready',
    },
    PATH_UNSAFE: {
        zh: '这个路径不安全，已拒绝操作', en: 'That path is not allowed for safety',
        adviceZh: '请换一个普通的文件或文件夹路径，不要选择系统目录或用户配置目录',
        adviceEn: 'Choose an ordinary file or folder, not a system or user profile directory',
    },
    PATH_TOO_LONG: {
        zh: '路径太长了，超出了系统限制', en: 'The path is longer than the system allows',
        adviceZh: '把文件移到层级更浅的目录再试', adviceEn: 'Move the file closer to the drive root and retry',
    },
    PATH_NOT_DIR: {
        zh: '路径中间的一段不是文件夹', en: 'Part of the path is not a folder',
        adviceZh: '检查路径里是不是把文件名当成了文件夹名', adviceEn: 'Check the path — a file name may be used where a folder is expected',
    },
    PATH_IS_DIR: {
        zh: '这是一个文件夹，不是文件', en: 'That path is a folder, not a file',
        adviceZh: '选具体的文件；要处理整个文件夹请换用支持目录的操作',
        adviceEn: 'Pick a specific file, or use an operation that accepts folders',
    },
    NAME_INVALID: {
        zh: '文件名里有系统不允许的字符', en: 'The file name contains characters the system does not allow',
        adviceZh: '避开 \\ / : * ? " < > | 这些字符', adviceEn: 'Avoid these characters: \\ / : * ? " < > |',
    },
    NAME_TOO_LONG: {
        zh: '文件名太长了', en: 'The file name is too long',
        adviceZh: '缩短文件名后重试', adviceEn: 'Shorten the file name and retry',
    },
    DISK_READONLY: {
        zh: '这个位置只能读，不能写', en: 'That location is read-only',
        adviceZh: '换一个可写的目录后重试', adviceEn: 'Choose a writable folder and retry',
    },
    ARCHIVE_UNSAFE: {
        zh: '压缩包内容不安全，已拒绝解压', en: 'The archive is unsafe and was not extracted',
        adviceZh: '确认压缩包来源可信，或换一个压缩包再试', adviceEn: 'Verify the archive source or try another archive',
    },
    STORE_KEY_FORBIDDEN: {
        zh: '不允许修改这个设置项', en: 'This setting cannot be changed',
        adviceZh: '请在设置页使用对应的开关', adviceEn: 'Use the matching switch on the settings page',
    },
    STORE_KEY_SUB: {
        zh: '设置项的子路径不允许直接写入', en: 'Sub-paths of this setting cannot be written directly',
        adviceZh: '请整体保存该设置项', adviceEn: 'Save the whole setting through the supported entry',
    },
    ROLLBACK_FAILED: {
        zh: '回滚没有完成，原数据可能仍在备份位置', en: 'Rollback did not complete',
        adviceZh: '先保留现场，重启应用后查看恢复提示再处理', adviceEn: 'Keep the files in place, restart the app, and follow the recovery prompt',
    },
    BACKUP_ROLLBACK_FAILED: {
        zh: '备份回滚没有完成', en: 'Backup rollback did not complete',
        adviceZh: '先保留现场，重启应用后查看恢复提示再处理', adviceEn: 'Keep the files in place, restart the app, and follow the recovery prompt',
    },
    FS_TX_JOURNAL_CORRUPT: {
        zh: '文件事务日志损坏，无法自动恢复', en: 'The file transaction journal is damaged',
        adviceZh: '先不要移动相关文件，重启应用后查看恢复提示', adviceEn: 'Do not move the files; restart the app and follow the recovery prompt',
    },
};
/* 既有模块已经挂在 Error.code 上的业务码，统一收编到可枚举目录。 */
const ALIASES = {
    CRITICAL: 'PATH_UNSAFE', CRITICAL_DEEP: 'PATH_UNSAFE', OTHER_HOME: 'PATH_UNSAFE', HOME: 'PATH_UNSAFE',
    ROOT: 'PATH_UNSAFE', DRIVE_RELATIVE: 'PATH_UNSAFE', ADS: 'PATH_UNSAFE', DEVICE_NAME: 'PATH_UNSAFE',
    TRAILING_DOT: 'PATH_UNSAFE', SEPARATOR: 'PATH_UNSAFE', EMPTY_NAME: 'INVALID_INPUT', EMPTY_PATH: 'INVALID_INPUT',
    ILLEGAL_CHAR: 'NAME_INVALID', EMPTY: 'INVALID_INPUT', BAD_PATH: 'PATH_UNSAFE', ABS_PATH: 'PATH_UNSAFE',
    SRC_CRITICAL: 'PATH_UNSAFE', DST_PROTECTED: 'PATH_UNSAFE', DST_UNC: 'PATH_UNSAFE', UNC_PATH: 'PATH_UNSAFE',
    PATH_TRAVERSAL: 'PATH_UNSAFE', TRAVERSAL: 'PATH_UNSAFE', LINK_UNSAFE: 'PATH_UNSAFE',
    BAD_ARG: 'BAD_ARGS', BAD_ARGS: 'BAD_ARGS', NEED_SIZE_INVALID: 'INVALID_INPUT',
    LOCKED: 'FILE_LOCKED', EEXIST: 'FILE_LOCKED', EPERM: 'PERMISSION', EACCES: 'PERMISSION',
    ENOENT: 'NOT_FOUND', ENOTDIR: 'PATH_NOT_DIR', EISDIR: 'PATH_IS_DIR', ENAMETOOLONG: 'PATH_TOO_LONG',
    EROFS: 'DISK_READONLY', ENOSPC: 'DISK_FULL', EBUSY: 'FILE_LOCKED', EINVAL: 'NAME_INVALID',
    ETIMEDOUT: 'TIMEOUT', ECONNREFUSED: 'UNKNOWN', ECONNRESET: 'UNKNOWN', ENOTFOUND: 'UNKNOWN',
    TOO_MANY_ENTRIES: 'TOO_LARGE', TOO_DEEP: 'TOO_LARGE', SYMLINK: 'ARCHIVE_UNSAFE', BOMB_RATIO: 'ARCHIVE_UNSAFE',
    FS_TX_INVALID: 'INVALID_INPUT', BAK_LEFTOVER: 'ROLLBACK_FAILED',
    STORE_KEY_FORBIDDEN: 'STORE_KEY_FORBIDDEN', STORE_KEY_SUB: 'STORE_KEY_SUB',
    RM_UNAVAILABLE: 'UNKNOWN', SHUTDOWN_NO_PLAN: 'UNKNOWN', SHUTDOWN_DENIED: 'UNKNOWN',
    NET_TIMEOUT: 'TIMEOUT', NET_RESET: 'UNKNOWN', NET_UNREACHABLE: 'UNKNOWN',
    ABORT: 'CANCELLED', ABORTED: 'CANCELLED',
};
exports.IPC_ERROR_CODES = Object.freeze(Array.from(new Set([...Object.keys(ENTRIES), ...Object.keys(ALIASES)])));
const CODE_SET = new Set(exports.IPC_ERROR_CODES);
function isKnownIpcCode(code) {
    return CODE_SET.has(code);
}
function lookupEntry(code) {
    if (Object.prototype.hasOwnProperty.call(ENTRIES, code))
        return ENTRIES[code];
    const alias = ALIASES[code];
    if (alias && Object.prototype.hasOwnProperty.call(ENTRIES, alias))
        return ENTRIES[alias];
    return ENTRIES.UNKNOWN;
}
function normalizeCode(raw) {
    if (!raw)
        return 'UNKNOWN';
    const upper = raw.toUpperCase();
    if (Object.prototype.hasOwnProperty.call(ENTRIES, upper))
        return upper;
    const alias = ALIASES[upper];
    if (alias && Object.prototype.hasOwnProperty.call(ENTRIES, alias))
        return alias;
    return 'UNKNOWN';
}
function errField(err, key) {
    if (!err || typeof err !== 'object')
        return undefined;
    return err[key];
}
function errMessageOf(err) {
    if (typeof err === 'string')
        return err;
    const m = errField(err, 'message');
    if (typeof m === 'string')
        return m;
    if (err == null)
        return '';
    return String(err);
}
const ERRNO_MAP = {
    1: 'EPERM', 2: 'ENOENT', 5: 'EACCES', 13: 'EACCES', 16: 'EBUSY',
    28: 'ENOSPC', 32: 'EBUSY', 110: 'ETIMEDOUT', 4058: 'ENOENT', 112: 'ENOSPC',
};
const PATTERN_RULES = [
    { re: /ENOSPC|no space left|磁盘空间不足|空间不够/i, code: 'DISK_FULL' },
    { re: /EACCES|EPERM|permission denied|拒绝访问/i, code: 'PERMISSION' },
    { re: /EBUSY|resource busy|being used by another|正被占用/i, code: 'FILE_LOCKED' },
    { re: /ENOENT|no such file|找不到/i, code: 'NOT_FOUND' },
    { re: /ENAMETOOLONG|path too long|路径过长/i, code: 'PATH_TOO_LONG' },
    { re: /ENOTDIR|not a directory|不是目录/i, code: 'PATH_NOT_DIR' },
    { re: /EISDIR|illegal operation on a directory|是一个目录/i, code: 'PATH_IS_DIR' },
    { re: /EROFS|read-only file system|只读/i, code: 'DISK_READONLY' },
    { re: /已取消|ABORTED|cancel+ed/i, code: 'CANCELLED' },
    { re: /未找到\s*(?:ffmpeg|ffprobe|7z)/i, code: 'ENGINE_MISSING' },
    { re: /目标体积|码率仅剩|无法压到目标/i, code: 'TOO_LARGE' },
    { re: /超时|timed?\s*out/i, code: 'TIMEOUT' },
];
function errnoName(raw, err) {
    if (raw)
        return raw.toUpperCase();
    const errnoVal = errField(err, 'errno');
    if (typeof errnoVal !== 'number' && typeof errnoVal !== 'string')
        return '';
    const n = Math.abs(Number(errnoVal));
    if (!Number.isFinite(n))
        return '';
    return ERRNO_MAP[n] || '';
}
function classifyCode(err, rawText) {
    const codeVal = errField(err, 'code');
    const raw = errnoName(typeof codeVal === 'string' ? codeVal : '', err);
    if (raw && /^ERR_(?:ENOSPC|DISK)/.test(raw))
        return 'DISK_FULL';
    if (raw && /^ERR_(?:EACCES|EPERM)/.test(raw))
        return 'PERMISSION';
    if (raw && CODE_SET.has(raw))
        return raw;
    for (const rule of PATTERN_RULES) {
        if (rule.re.test(rawText))
            return rule.code;
    }
    return 'UNKNOWN';
}
/** 清掉内部路径、命令行与堆栈，只保留可给用户看的短句。 */
function sanitizeMessage(input, lang = 'zh') {
    const raw = typeof input === 'string' ? input : input == null ? '' : String(input);
    if (!raw)
        return '';
    const placeholder = lang === 'en' ? '<path>' : '<路径>';
    const cmdPlaceholder = lang === 'en' ? '<command>' : '<命令>';
    let s = raw.replace(/\r/g, '\n');
    s = s.split('\n').filter((line) => !/^\s*at\s+\S/.test(line) && !/^\s*Error:\s*/.test(line)).join(' ');
    s = s.replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\s"'<>|]+/g, placeholder);
    s = s.replace(/(?:^|[\s"'(=])\/(?:[\w.-]+\/)+[\w.-]+/g, (m) => m.replace(/\/[^\s]*/, ' ' + placeholder));
    s = s.replace(/(?:Command failed:?|failed to spawn|spawn\s+\S+|cmd(?:\.exe)?\s+\/[^\s]*|\bpowershell(?:\.exe)?\s+[^\n]*)/gi, cmdPlaceholder);
    s = s.replace(/(?:^|\s)(?:at\s+)?(?:require\s*\(|module\.exports|node:internal)/g, ' ');
    s = s.replace(/\s*\bat\s+[^\s()]+:\d+(?::\d+)?\)?/gi, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    if (s.length > 240)
        s = s.slice(0, 240) + '…';
    return s;
}
function looksUnsafe(raw) {
    return /[A-Za-z]:[\\/]|\\\\|Command failed|failed to spawn|\bspawn\s+\S|cmd(?:\.exe)?\s|\bpowershell(?:\.exe)?\s|\n\s*at\s+\S/i.test(raw);
}
function rawSafeMessage(err, lang) {
    const raw = errMessageOf(err);
    if (!raw)
        return '';
    if (looksUnsafe(raw))
        return '';
    return sanitizeMessage(raw, lang);
}
function pick(lang, zh, en) {
    return lang === 'en' ? en : zh;
}
/** 构造统一的 IPC 失败信封；code 保证落在 IPC_ERROR_CODES 内。 */
function makeFailure(codeRaw, lang = 'zh', overrides = {}) {
    const code = normalizeCode(codeRaw);
    const entry = lookupEntry(code);
    const customMsg = overrides.message ? sanitizeMessage(overrides.message, lang) : '';
    const customAdvice = overrides.advice ? sanitizeMessage(overrides.advice, lang) : '';
    const base = {
        ok: false,
        code,
        error: customMsg || pick(lang, entry.zh, entry.en),
        advice: customAdvice || pick(lang, entry.adviceZh, entry.adviceEn),
        messageKey: 'ipcError.' + code,
    };
    if (overrides.extra) {
        for (const [k, v] of Object.entries(overrides.extra)) {
            if (k === 'ok' || k === 'code' || k === 'error' || k === 'advice' || k === 'messageKey')
                continue;
            base[k] = v;
        }
    }
    return base;
}
/** 把任意异常归一成可枚举错误码 + 本地化提示，并移除路径、命令与堆栈。 */
function toFailure(err, lang = 'zh') {
    const ownCode = errField(err, 'code');
    const rawText = [errMessageOf(err), typeof ownCode === 'string' ? ownCode : '', errField(err, 'stderr'), errField(err, 'stdout')]
        .filter((x) => x != null && x !== '')
        .map(String)
        .join(' ');
    const classified = classifyCode(err, rawText);
    const code = normalizeCode(classified);
    const entry = lookupEntry(code);
    const ownAdvice = errField(err, 'advice');
    const safeAdvice = typeof ownAdvice === 'string' ? sanitizeMessage(ownAdvice, lang) : '';
    const specific = code === 'UNKNOWN' || code === 'INVALID_INPUT' || code === 'BAD_ARGS';
    if (specific) {
        const safeMsg = rawSafeMessage(err, lang);
        if (safeMsg) {
            return makeFailure(code, lang, { message: safeMsg, advice: safeAdvice || undefined });
        }
    }
    return makeFailure(code, lang, {
        advice: safeAdvice || undefined,
        message: pick(lang, entry.zh, entry.en),
    });
}
