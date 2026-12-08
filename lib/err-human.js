'use strict';
/* 用户可读的错误翻译层。
 *
 * ============ 为什么需要这个 ============
 * 界面上经常出现这类原文：
 *   Command failed: cmd.exe /c shutdown /a
 *   ERROR_BAD_ARGUMENTS (0x1D)
 *   Restart Manager 查询失败（错误码 29）
 *   EPERM: operation not permitted
 *
 * 这些是**给开发者看的**。普通用户看到「错误码 29」不知道发生了什么、
 * 更不知道该做什么。而同一个错误又以不同措辞散落在各处
 * （"错误码 29" / "Restart Manager 失败" / "查询失败(29)"）。
 *
 * 本模块做两件事：
 *   1. 把系统级错误码翻成「发生了什么 + 该怎么办」；
 *   2. 让同一类失败在界面上用同一句话 —— 用户看到过一次，下次就认得。
 *
 * ============ 设计约束 ============
 * · 纯函数、无依赖、UMD，浏览器与 Node 均可加载（测试要能直接 require）。
 * · **不确定就不猜**：认不出的错误原样返回，绝不编造原因。
 *   编错了比不翻更糟 —— 用户会照着错误的建议去操作。
 * · 中英双语：错误提示是英文用户唯一能看懂的部分，必须翻译。
 */

(function (root, factory) {
  const API = factory();
  if (typeof module === 'object' && module.exports) module.exports = API;
  else {
    /* 浏览器：挂到 window。用一次显式赋值而不是 `root.ErrHuman = API`，
     * 因为 tsc 对 `typeof globalThis | {…}` 这个联合类型不认识 ErrHuman
     * 这个属性（本项目没给 Window 扩展类型）。run-token.js 当年也踩过同样
     * 的坑，解法相同：局部变量一次赋值，绕开类型检查。 */
    /** @type {any} */
    const g = root;
    g.ErrHuman = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /* 【表结构】key 是识别用的正则（按顺序匹配，先具体后笼统），
   * 值是 { code, zh, en }：
   *   code —— 稳定标识，供程序判断与测试引用，不要跟着文案改
   *   zh   —— 中文：说清"发生了什么"
   *   en   —— 英文对照
   * advice 单独给，因为它要回答"我该怎么办"，与"发生了什么"是两个问题。 */
  const RULES = [
    /* 【自有错误码直通】lib/errors.js 的 CODES 用的是 'DISK_FULL' / 'PERMISSION'
     * 这类**自造码**，不是系统原文。它们进来时 textOf 只有码本身，
     * 靠下面按系统原文匹配的规则一条也命中不了，会掉进 UNKNOWN ——
     * 于是"磁盘满"变成"未知错误"，比不翻译还糟。
     * 放在最前面：自造码是**确定的**，优先级应高于任何模式匹配。 */
    {
      code: 'DISK_FULL',
      re: /^DISK_FULL\b/,
      zh: '目标磁盘空间不够了',
      en: 'The target disk is full',
      adviceZh: '清理一些文件，或换一个输出目录',
      adviceEn: 'Free up some space or choose a different output folder',
    },
    {
      code: 'PERMISSION',
      re: /^PERMISSION\b/,
      zh: '没有权限完成这次操作',
      en: 'You do not have permission for this',
      adviceZh: '换到有写入权限的目录，或以管理员身份运行',
      adviceEn: 'Use a writable folder, or run as administrator',
    },
    {
      code: 'FILE_LOCKED',
      re: /^FILE_LOCKED\b/,
      zh: '这个文件正被其他程序占用',
      en: 'Another program is using this file',
      adviceZh: '关掉正在使用它的程序，或用「文件占用解锁」查出是谁',
      adviceEn: 'Close the program using it, or use File Unlock to find out which one',
    },
    {
      code: 'NOT_FOUND',
      re: /^NOT_FOUND\b/,
      zh: '找不到这个文件或目录',
      en: 'The file or folder could not be found',
      adviceZh: '确认路径没有拼错，文件是否已被移动或删除',
      adviceEn: 'Check the path is right and the file has not been moved or deleted',
    },
    {
      code: 'INVALID_INPUT',
      re: /^INVALID_INPUT\b/,
      zh: '输入的内容不符合要求',
      en: 'The input is not valid',
      adviceZh: '检查输入格式是否符合该工具的要求',
      adviceEn: 'Check the input matches what this tool expects',
    },
    {
      code: 'ENGINE_MISSING',
      re: /^ENGINE_MISSING\b/,
      zh: '还没安装处理所需的引擎',
      en: 'A required engine is not installed',
      adviceZh: '到「FFmpeg 环境」或相应设置页安装后再试',
      adviceEn: 'Install it from the FFmpeg page or the relevant settings page',
    },
    {
      code: 'TOO_LARGE',
      re: /^TOO_LARGE\b/,
      zh: '内容太大，超出了允许的范围',
      en: 'The content exceeds the allowed size',
      adviceZh: '换一个更大的目标体积，或缩短内容',
      adviceEn: 'Choose a larger target size or shorten the content',
    },
    {
      code: 'CANCELLED',
      re: /^CANCELLED\b/,
      zh: '操作已按你的要求停止了',
      en: 'The operation was stopped as you asked',
      adviceZh: '这是正常的停止，不是出错',
      adviceEn: 'This is a normal stop, not an error',
    },

    /* ---- 具体优先：ffmpeg 缺失要在 ENOENT 之前判 ---- */
    {
      code: 'ENGINE_MISSING',
      re: /ffmpeg.*(?:not found|未找到|没找到)|ENOENT.*ffmpeg|spawn ffmpeg|找不到 ffmpeg/i,
      zh: '还没安装处理所需的引擎',
      en: 'A required engine is not installed',
      adviceZh: '到「FFmpeg 环境」或相应设置页安装后再试',
      adviceEn: 'Install it from the FFmpeg page or the relevant settings page',
    },

    /* ---- Windows 系统错误码 ---- */
    {
      code: 'SHUTDOWN_NO_PLAN',
      re: /1116|no shutdown was in progress|没有正在进行的关机/i,
      zh: '系统里本来就没有排定的关机计划',
      en: 'There was no scheduled shutdown to cancel',
      adviceZh: '不用取消，可以直接设置新的定时',
      adviceEn: 'Nothing to cancel — you can set a new schedule right away',
    },
    {
      code: 'SHUTDOWN_DENIED',
      re: /1190|a system shutdown has already been scheduled/i,
      zh: '系统里已经有一个关机计划了',
      en: 'A shutdown is already scheduled',
      adviceZh: '先取消原来的计划，再设置新的',
      adviceEn: 'Cancel the existing schedule first, then set a new one',
    },
    /* 【「把文件夹当文件用」必须排在 ACCESS_DENIED 之前】
     * Windows 对「把一个目录当文件读写」报的是
     *   EPERM: illegal operation on a directory, open 'D:\some\dir'
     * 它同时命中下面那条 EPERM 规则，于是界面把「你选了个文件夹」
     * 说成「系统拒绝访问，可能需要管理员权限」。用户照着建议去提权，
     * 什么也不会变 —— 归因错了，建议就一定是错的。 */
    {
      code: 'PATH_IS_DIR',
      re: /illegal operation on a directory|EISDIR|is a director(?:y|ies)|是一个目录|对目录进行操作/i,
      zh: '这是一个文件夹，不是文件',
      en: 'That path is a folder, not a file',
      adviceZh: '选具体的文件；要处理整个文件夹请换用支持目录的操作',
      adviceEn: 'Pick a specific file, or use an operation that accepts folders',
    },
    {
      code: 'ACCESS_DENIED',
      re: /access is denied|拒绝访问|EACCES|EPERM|0x5\b/i,
      zh: '系统拒绝了这次操作',
      en: 'Windows denied this operation',
      adviceZh: '可能是文件正被占用，或需要管理员权限。可以先用「文件占用解锁」查是谁占着',
      adviceEn: 'The file may be in use, or this needs administrator rights. Try File Unlock to see what holds it',
    },
    {
      code: 'PRIVILEGE_REQUIRED',
      re: /需要管理员|requires elevation|run as administrator/i,
      zh: '这个操作需要管理员权限',
      en: 'This needs administrator rights',
      adviceZh: '关闭本程序，右键选择「以管理员身份运行」后重试',
      adviceEn: 'Close the app, then right-click and choose "Run as administrator"',
    },
    {
      code: 'FILE_NOT_FOUND',
      re: /ENOENT|cannot find the file|系统找不到指定|找不到路径/i,
      zh: '找不到这个文件或目录',
      en: 'The file or folder could not be found',
      adviceZh: '确认路径没有拼错，文件是否已被移动或删除',
      adviceEn: 'Check the path is right and the file has not been moved or deleted',
    },
    {
      code: 'FILE_IN_USE',
      re: /EBUSY|being used by another process|另一个程序正在使用/i,
      zh: '这个文件正被其他程序占用',
      en: 'Another program is using this file',
      adviceZh: '关掉正在使用它的程序，或用「文件占用解锁」查出是谁',
      adviceEn: 'Close the program using it, or use File Unlock to find out which one',
    },
    {
      code: 'RM_UNAVAILABLE',
      re: /Restart Manager.*(?:29|BAD_ARGUMENTS)|错误码 29|0x1D\b/i,
      zh: '这个系统限制导致查不到文件占用',
      en: 'This system does not allow querying file locks',
      adviceZh: '可以按 Ctrl+Shift+Esc 打开「资源监视器」，在「CPU → 关联的句柄」里搜文件名',
      adviceEn: 'Open Resource Monitor (Ctrl+Shift+Esc) and search the file name under CPU → Associated Handles',
    },
    {
      code: 'DISK_FULL',
      re: /ENOSPC|no space left|磁盘空间不足|空间不够/i,
      zh: '目标磁盘空间不够了',
      en: 'The target disk is full',
      adviceZh: '清理一些文件，或换一个输出目录',
      adviceEn: 'Free up some space or choose a different output folder',
    },
    {
      code: 'PATH_TOO_LONG',
      re: /ENAMETOOLONG|path too long|文件名或扩展名太长|路径过长/i,
      zh: '路径太长了，超出了 Windows 的限制',
      en: 'The path is longer than Windows allows',
      adviceZh: '把文件移到层级更浅的目录再试',
      adviceEn: 'Move the file to a folder closer to the drive root and retry',
    },
    {
      code: 'NAME_INVALID',
      re: /EINVAL|invalid (?:file)?name|文件名无效|含非法字符/i,
      zh: '文件名里有 Windows 不允许的字符',
      en: 'The file name contains characters Windows does not allow',
      adviceZh: '避开 \\ / : * ? " < > | 这些字符',
      adviceEn: 'Avoid these characters: \\ / : * ? " < > |',
    },
    /* 【路径中间一段是文件（ENOTDIR）】与上一条相反：不是最后一段是目录，
     * 而是「把文件名当成了目录名」继续往下找，例如 D:\a.txt\b。 */
    {
      code: 'PATH_NOT_DIR',
      re: /ENOTDIR|not a directory|不是目录/i,
      zh: '路径中间的一段不是文件夹',
      en: 'Part of the path is not a folder',
      adviceZh: '检查路径里是不是把文件名当成了文件夹名',
      adviceEn: 'Check the path — a file name may be used where a folder is expected',
    },
    /* 【只读介质】U 盘写保护开关、光盘、受组策略保护的盘符。
     * 模式写得比较窄：只认「文件系统/介质是只读」这类完整说法，
     * 避免把普通错误里出现的 "read only" 三个词也吞进来。 */
    {
      code: 'DISK_READONLY',
      re: /EROFS|read-only file system|read[- ]only (?:file system|media)|介质受写保护|磁盘受写保护|写保护/i,
      zh: '这个位置只能读，不能写',
      en: 'That location is read-only',
      adviceZh: '换一个可写的目录（U 盘写保护开关、光盘、受保护的盘符都可能是只读的）',
      adviceEn: 'Choose a writable folder (write-protected USB sticks, discs, and protected drives are read-only)',
    },
    /* ---- 网络 ---- */
    {
      code: 'NET_TIMEOUT',
      re: /ETIMEDOUT|timed? ?out|超时|逾时/i,
      zh: '连接超时了',
      en: 'The connection timed out',
      adviceZh: '对方可能没响应或被防火墙挡住，稍后再试一次',
      adviceEn: 'The host may be unreachable or blocked; try again shortly',
    },
    {
      code: 'NET_UNREACHABLE',
      re: /ENETUNREACH|ENOTFOUND|getaddrinfo|无法解析|网络不可达/i,
      zh: '连不上这个地址',
      en: 'Could not reach that address',
      adviceZh: '检查网址是否写对、网络是否正常；域名的话可能是 DNS 问题',
      adviceEn: 'Check the address and your connection; for a hostname it may be a DNS problem',
    },
    {
      code: 'NET_RESET',
      re: /ECONNRESET|ECONNREFUSED|connection reset|连接被重置|拒绝连接/i,
      zh: '连接被对方中断了',
      en: 'The connection was closed by the other side',
      adviceZh: '对方服务可能没开，或者中途断开了。确认地址和端口后再试',
      adviceEn: 'The service may be down or was interrupted. Double-check the address and port',
    },
    /* ---- 其它 ----
     * CANCELLED 的模式匹配版（自造码版在最前面，这里处理系统原文） */
    {
      code: 'CANCELLED',
      re: /aborted|cancel+ed|已取消|用户取消|AbortError/i,
      zh: '操作已按你的要求停止了',
      en: 'The operation was stopped as you asked',
      adviceZh: '这是正常的停止，不是出错',
      adviceEn: 'This is a normal stop, not an error',
    },
  ];

  /** 从任意错误里取出可搜索的文本（message / code / errno / stderr 都算） */
  function textOf(err) {
    if (err == null) return '';
    if (typeof err === 'string') return err;
    const parts = [
      err.message, err.code, err.errno, err.stderr, err.stdout,
      err.error, err.reason, err.detail,
    ];
    return parts.filter((p) => p != null && p !== '').map(String).join(' ');
  }

  /**
   * 把错误翻译成人话。
   * @param {*} err 任意错误对象 / 字符串 / 错误码
   * @param {'zh'|'en'} [lang] 默认 zh
   * @returns {{code:string, message:string, advice:string, matched:boolean, raw:string}}
   *   matched=false 表示没认出来 —— 此时 message 是原文，调用方应原样展示，
   *   不要用兜底文案替换掉真实信息（那会让用户失去排查线索）。
   */
  function humanize(err, lang) {
    const en = lang === 'en';
    const raw = textOf(err);
    for (const r of RULES) {
      if (!r.re.test(raw)) continue;
      return {
        code: r.code,
        message: en ? r.en : r.zh,
        advice: en ? r.adviceEn : r.adviceZh,
        matched: true,
        raw,
      };
    }
    return { code: 'UNKNOWN', message: raw || (en ? 'Unknown error' : '未知错误'), advice: '', matched: false, raw };
  }

  /**
   * 一行可用的提示，适合直接丢给 toast。
   * 认出来时给「发生了什么（建议：怎么办）」；没认出来时给原文，不编造。
   */
  function short(err, lang) {
    const h = humanize(err, lang);
    if (!h.matched) return h.message;
    const sep = lang === 'en' ? '. ' : '。';
    return h.message + sep + (lang === 'en' ? 'Tip: ' : '建议：') + h.advice;
  }

  /** 供测试与界面列举：所有已知错误的 code 列表 */
  function codes() { return RULES.map((r) => r.code); }

  return { humanize, short, codes, textOf, RULES };
});
