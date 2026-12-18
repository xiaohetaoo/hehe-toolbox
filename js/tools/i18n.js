/* 工具页文案的双语表 + 取词函数（任务 4 选 B：开始迁移）。
 *
 * ============ 这一轮到底做了什么 ============
 * 之前的状态是「看起来支持英文，其实不支持」：界面外壳（导航、首页、设置、
 * 状态栏）完整双语，但 23 个工具模块里只有 1 个用了 T('...')，
 * 其余约 2468 条中文字面量切到 English 后原样显示。
 * 这不是 bug，是**没做完**，但对外没有任何说明 —— 用户切了英文点进工具，
 * 看到整屏中文只会认为功能坏了。
 *
 * 本轮不假装「100 个工具全翻译」。做法是：把机制建起来、迁两个小工具
 * （二维码、哈希校验）作为样板并配上测试，其余保持中文且**在设置页写清边界**。
 *
 * ============ 取词方向是反的，这是刻意的 ============
 * 调用点写的是**中文原文**：TT('qr', '保存 PNG')
 *
 *   · 中文模式 → 直接返回调用点那个字面量，**一条早退**，不做任何查表。
 *     这样「中文下零行为改动」是结构上保证的，不依赖表里中文写得对不对；
 *     表里也就不用存中文，少一半维护量。
 *   · 英文模式 → 查 TOOL_TEXT[domain][中文原文]，查不到就**回退中文**。
 *     漏翻的表现是「这一条还是中文」，而不是空白、undefined 或键名。
 *
 * 对比传统的 T('qr.save') 键名方案：键名方案要求每个调用点再想一个键名，
 * 而且中文原文和键名一旦对不上就会出现「文案改了、键没改」的静默漂移。
 * 用中文原文做键，改文案时漏改表就会立刻回退成中文（可见），不会静默错。
 *
 * ============ 新增一个工具要做什么 ============
 * 1) 在 TOOL_TEXT 里加一个域（例如 media: {...}），键是中文原文；
 * 2) 调用点写 TT('media', '开始压缩')；
 * 3) scripts/test-tool-i18n.js 会自动校验「调用点用到的每一条原文都有英文」
 *    以及「表里没有用不到的孤儿条目」—— 新增/删除靠测试兜住。
 */
(function (root) {
  'use strict';

  /* 每个域一个扁平表：中文原文 → 英文。
   * 插值用 {n} / {s} 这类占位符，与 js/i18n.js 外壳那套一致。 */
  const TOOL_TEXT = {
    qr: {
      '输入文本、网址、WiFi 信息等…': 'Enter text, a URL, Wi-Fi info, …',
      '640px（高清）': '640px (HD)',
      '容错 L': 'Level L',
      '容错 M': 'Level M',
      '容错 Q': 'Level Q',
      '容错 H': 'Level H',
      '输入内容后自动生成': 'Type something and it generates automatically',
      '保存 PNG': 'Save PNG',
      '请先生成二维码': 'Generate a QR code first',
      '已保存：{p}': 'Saved: {p}',
      '内容': 'Content',
      '尺寸': 'Size',
      '容错': 'Error correction',
      '二维码': 'QR code',
      '拖入或选择二维码图片': 'Drop a QR code image, or click to choose',
      '还没有选择图片': 'No image selected yet',
      '图片': 'Images',
      '识别结果…': 'Decoded result…',
      '识别成功': 'Decoded successfully',
      '未识别到二维码，请确保图片清晰完整':
        'No QR code found — make sure the image is clear and complete',
      '二维码识别引擎加载失败：': 'Failed to load the QR decoder: ',
      '图片加载失败，请确认文件是有效的图片':
        'Failed to load the image — make sure the file is a valid image',
      '图片尺寸无效，请换一张图片':
        'Invalid image size — choose another image',
      '图片过大，请先缩小到 1600 万像素以内再识别':
        'Image too large — shrink it below 16 megapixels and try again',
      '二维码识别失败：': 'QR decode failed: ',
      '图片加载失败，请确认剪贴板里是有效的图片':
        'Failed to load the image — make sure the clipboard contains a valid image',
      '从剪贴板识别': 'Decode from clipboard',
      '剪贴板中没有图片': 'No image in the clipboard',
      '剪贴板图片': 'Clipboard image',
      '选择图片': 'Choose image',
      '识别结果': 'Result',
      '复制': 'Copy',
      '打开链接': 'Open link',
      '识别结果不是 http/https 链接': 'The decoded text is not an http/https link',
    },
    /* EXIF 查看：v0.4.2 从「只有工具名双语」扩到正文。
     * 键仍是中文原文 —— 中文模式下走一条早退，不查表，所以零行为改动。 */
    exif: {
      '拖入 JPEG 照片查看 EXIF': 'Drop a JPEG photo to inspect its EXIF',
      '还没有选择照片': 'No photo selected yet',
      '照片': 'Photos',
      '未找到 EXIF 信息（可能已被清除或不是照片）':
        'No EXIF data found — it may have been stripped, or this is not a photo',
      '清除 EXIF 并保存副本': 'Strip EXIF and save a copy',
      '已保存无 EXIF 副本：{p}': 'Saved EXIF-free copy: {p}',
      '保存失败：{e}': 'Save failed: {e}',
      '已离开页面，读取已中断': 'Left the page — the read was cancelled',
    },
    /* 截图标注：v0.4.2 迁正文。 */
    snip: {
      '请在屏幕上拖动框选区域…（Esc 取消）': 'Drag to select a region on screen… (Esc to cancel)',
      '截图窗口已打开': 'Screenshot window opened',
      '已有截图正在进行，请先完成或取消': 'A screenshot is already in progress — finish or cancel it first',
      '截图未能启动': 'The screenshot could not be started',
      '截图标注': 'Snip & Annotate',
      '开始截图': 'Start snip',
      '拖动框选 → 工具条标注（矩形/箭头/画笔/文字/马赛克，可撤销）→ 复制 / 保存 / 贴图 / OCR':
        'Drag to select → annotate in the toolbar (box / arrow / pen / text / blur, undoable) → copy / save / pin / OCR',
      '完整链路：截图 → 标注 → 贴图置顶（悬浮参考）→ OCR 识别文字；托盘右键也可直接截图':
        'Full chain: snip → annotate → pin on top as a floating reference → OCR the text. You can also snip from the tray menu.',
      '快捷贴图': 'Quick pin',
      '贴剪贴板图片': 'Pin clipboard image',
      '已贴图': 'Pinned',
      '把剪贴板里的图片变成置顶小窗（Snipaste 式）':
        'Turn the clipboard image into an always-on-top window (Snipaste style)',
    },
    /* 文本编解码（base64 / url / unicode / html / hex 五个工具）：v0.4.2 迁正文。 */
    codec: {
      '原文': 'Source',
      'Base64': 'Base64',
      '解码模式': 'Decode mode',
      '编码模式': 'Encode mode',
      'Base64 输入': 'Base64 input',
      '解码结果': 'Decoded result',
      'URL 编码': 'URL encoding',
      ' 全量编码（含 : / ? 等保留字符）': ' Full encoding (including reserved chars like : / ?)',
      'Unicode 转义': 'Unicode escape',
      'HTML 转义': 'HTML escape',
      '还原': 'Unescape',
      '还原结果': 'Unescaped result',
      '文本': 'Text',
      '十六进制': 'Hexadecimal',
      '空格分隔': 'Space separated',
      '无分隔': 'No separator',
      '逗号分隔': 'Comma separated',
      '\\x 前缀': '\\x prefix',
    /* ---- 第十七轮补：编辑态的按钮、错误归因、结果区前缀此前是裸中文 ---- */
    '编码': 'Encode',
    '解码': 'Decode',
    '转义': 'Escape',
    '格式': 'Format',
    '注意：': 'Note: ',
    '解码失败：': 'Decode failed: ',
    '格式错误：': 'Format error: ',
    '（原始报错：{m}）': ' (original error: {m})',
    '这段内容不是 Base64（里面有中文或表情）。Base64 只包含 A-Z a-z 0-9 + / = 这些字符 —— 请确认你粘的是编码后的结果。':
      'This is not Base64 — it contains Chinese text or emoji. Base64 only uses A-Z a-z 0-9 + / = — make sure you pasted the encoded result.',
    '这段内容里有不属于 Base64 的字符（只允许 A-Z a-z 0-9 + / =）。可能混入了中文标点、引号或说明文字。':
      'This contains characters that are not valid Base64 (only A-Z a-z 0-9 + / = are allowed). Chinese punctuation, quotes or notes may have slipped in.',
    '无法解码为文本。请确认内容完整的 Base64（可能把原文当成了编码结果）。':
      'Could not decode to text. Make sure the Base64 is complete (you may have pasted the original text instead of its encoding).',
    '这串字节不是合法的 UTF-8。如果原文是中文，多半是 GBK 编码（抓包、旧系统、记事本「ANSI」另存都是 GBK），本工具只做 UTF-8。':
      'These bytes are not valid UTF-8. If the original text was Chinese it is probably GBK (packet captures, legacy systems and Notepad "ANSI" saves are all GBK); this tool only handles UTF-8.',
    '无效的十六进制输入：只能是 0-9 / a-f，且每字节两位（长度必须是偶数）':
      'Invalid hex input: only 0-9 / a-f are allowed, two characters per byte (the length must be even)',
    'URL 解码失败：百分号转义不完整或字节序列不是合法的 UTF-8（例如 %ZZ，或 % 后不足两位十六进制数）。':
      'URL decoding failed: incomplete percent-escape or an invalid UTF-8 byte sequence (for example %ZZ, or fewer than two hex digits after %).',
    },
    /* 三栏对比：v0.4.2 迁正文。插值占位与 js/i18n.js 一致用 {名}。 */
    diff3: {
      '基准版本（两边共同的原稿）…': 'Base version (the original both sides started from)…',
      'A 的改法…': "A's changes…",
      'B 的改法…': "B's changes…",
      '读取失败：{e}': 'Read failed: {e}',
      '一致': 'Same',
      '两边都删了': 'Deleted on both',
      '仅 A 改': 'A only',
      '仅 B 改': 'B only',
      '冲突': 'Conflict',
      '两边改成一样': 'Both changed the same way',
      '行数不一致': 'Line count mismatch',
      '请至少填入基准版本与一份改法': 'Fill in the base version and at least one set of changes',
      '{n} 处冲突': '{n} conflict(s)',
      '无冲突': 'No conflicts',
      '仅 A 改 {n} 行': 'A only: {n} line(s)',
      '仅 B 改 {n} 行': 'B only: {n} line(s)',
      '两边改成一样 {n} 行': 'Both changed the same way: {n} line(s)',
      '行数不一致 {n} 行': 'Line count mismatch: {n} line(s)',
      '三份文本的行数不同。本工具按行号对齐，行数不一致的位置已标橙——那种情况下后面的行可能整体错位，建议先让三份文本行数一致再比。':
        'The three texts have different line counts. This tool aligns by line number, and mismatched rows are marked in orange — after that point the rest may be shifted, so it is best to make the line counts match first.',
      /* 按内容对齐（LCS）之后新增的两条说明，以及空格位的占位文案。 */
      '文本行数过多，没有做内容对齐（按行号逐行比较）：插入/删除行之后的部分可能整体错位，建议拆小后再比。':
        'Too many lines to align by content (comparing line by line instead): anything after an inserted or deleted line may be shifted, so compare smaller pieces.',
      '已按内容对齐：A / B 里与基准相同的行会自动配对，某一边插入或删除一行不会让后面整体错位。':
        'Aligned by content: lines that match the base are paired automatically, so inserting or deleting one line does not shift everything after it.',
      '（无基准行）': '(no base line)',
      '（无）': '(none)',
      '行号': 'Line',
      '基准': 'Base',
      '只显示有差异的行及其前后 2 行（共 {total} 行，显示 {shown} 行）。':
        'Showing only changed lines with 2 lines of context ({shown} of {total} lines shown).',
      '复制冲突行': 'Copy conflicting lines',
      '第 {n} 行：\n  A: {a}\n  基准: {base}\n  B: {b}':
        'Line {n}:\n  A: {a}\n  Base: {base}\n  B: {b}',
      '没有冲突行': 'No conflicting lines',
      '基准版本（两边共同的原稿）': 'Base version (the original both sides started from)',
      '打开文件': 'Open file',
      'A 的改法': "A's changes",
      'B 的改法': "B's changes",
      '对比结果': 'Result',
      '开始对比': 'Compare',
      /* ---- 合并模式（v0.8.3）----
       * 这些文案是新增功能带的，不补进表里英文模式下会漏成中文
       * （test-tool-i18n 会红，这是它该做的事）。 */
      '进入合并模式': 'Merge mode',
      '合并结果': 'Merged result',
      '还有 {n} 行冲突未决定': '{n} conflict(s) still undecided',
      '所有冲突已决定': 'All conflicts decided',
      '（无此行）': '(no such line)',
      '删除': 'Delete',
      '全部采用 A': 'Take all from A',
      '全部采用 B': 'Take all from B',
      '复制': 'Copy',
      '另存为': 'Save as',
      '保存合并结果': 'Save merged result',
      '已保存：{p}': 'Saved: {p}',
      '保存失败：{e}': 'Save failed: {e}',
    },
    hash: {
      '文件校验': 'File',
      '文本校验': 'Text',
      '拖入文件进行校验，或点击选择': 'Drop files to hash, or click to choose',
      '还没有添加文件': 'No files added yet',
      '计算失败: {e}': 'Failed: {e}',
      '复制': 'Copy',
      '模式': 'Mode',
      '输入文本…': 'Enter text…',
    },
    env: {
      '安装后加入当前用户环境（推荐）': "Add to this user's environment (recommended)",
      '仅本工具箱使用（不改环境变量）': 'This app only (no environment changes)',
      '停止下载': 'Stop download',
      /* 「没有进行中的下载」已删除：R16 起取消在无 job id 时也有语义
       * （"已取消本次安装"），那句提示不再被任何调用点使用。 */
      '已请求停止': 'Stop requested',
      '正在取消上一次安装，请稍候': 'Canceling the previous installation, please wait',
      '下载中 {pct}% · {mb} MB': 'Downloading {pct}% · {mb} MB',
      '下载完成，校验与解压中…': 'Download complete; verifying and extracting…',
      '读取环境清单…': 'Loading runtime list…',
      '读取失败：': 'Failed to load: ',
      '检测本机已有环境…': 'Detecting installed runtimes…',
      '检测本机环境失败：': 'Failed to detect runtimes: ',
      '本机已检测到的环境': 'Detected on this machine',
      '{n} 项': '{n} found',
      '无': 'none',
      '没有检测到已安装的 Python / Java / Node / GCC —— 直接往下安装即可':
        'No Python / Java / Node / GCC detected — install one below',
      '版本未知': 'Version unknown',
      '工具箱已装': 'Installed by this app',
      '仅本机': 'System only',
      '加入用户环境后，新开的终端会优先使用工具箱里的版本；系统原有版本不会被删除或修改。':
        'Once added, new terminals prefer the toolbox version; existing installs are not removed or modified.',
      '检测到已有版本': 'Existing versions detected',
      '· {name}：本机 {ver}（{path}）': '· {name}: system {ver} ({path})',
      '加入用户环境后，新终端会优先使用工具箱版本（旧版本仍在，只是不在 PATH 最前面）。不想改变现有行为就选「仅本工具箱使用」。':
        'After adding, new terminals prefer the toolbox version (the old one stays, just not first in PATH). Choose "This app only" to keep current behavior.',
      '已安装': 'Installed',
      '已删除': 'Deleted',
      '加入用户环境': 'Add to user environment',
      '从用户环境移除': 'Remove from user environment',
      '没有可加入的环境': 'Nothing to add (install first)',
      '已加入用户环境': 'Added to user environment',
      '删除': 'Delete',
      '下载安装': 'Download & install',
      '加入环境': 'Add to environment',
      '从环境移除': 'Remove from environment',
      '官方安装器': 'Official installer',
      '本机已装：{ver}（{path}）': 'System: {ver} ({path})',
      '已有操作进行中': 'Another operation is in progress',
      '将下载并安装 {name} {ver}（{fmt}，来源已在清单里固定并校验 SHA-256）。':
        'Will download and install {name} {ver} ({fmt}); the source is pinned and SHA-256 verified.',
      '安装后会把它的 bin 目录加入「当前用户」的 PATH（Java 还会设 JAVA_HOME）——新开的终端会优先使用它。系统 PATH 不会被修改，随时可撤销。':
        "After install its bin directory is added to the current user's PATH (Java also sets JAVA_HOME) — new terminals prefer it. System PATH is not modified; you can undo anytime.",
      '不会修改任何环境变量；之后可以用「打开带环境的终端」使用它（或随时再点「加入环境」）。':
        'No environment variables are changed; use "Open terminal with environment" instead (or click "Add to environment" later).',
      '注意：本机已检测到 {name} {ver}，加入后新终端会优先使用工具箱版本。':
        'Note: {name} {ver} was detected on this machine; after adding, new terminals prefer the toolbox version.',
      '确定继续？': 'Continue?',
      '安装 {name}': 'Install {name}',
      '开始下载': 'Start download',
      '准备下载…': 'Preparing download…',
      '已安装，无需重复下载': 'Already installed; no re-download needed',
      '已安装 {name} {ver}': 'Installed {name} {ver}',
      '，并已加入用户环境': ', and added to the user environment',
      '删除 {name}': 'Delete {name}',
      '将删除工具箱里的 {name} {ver}（只删工具箱自己的目录）。\n如果它已加入用户环境，会同时从 PATH 里移除。系统里另行安装的版本不受影响。':
        'This removes {name} {ver} from the toolbox (only its own directory).\nIf it was added to the user environment it is also removed from PATH. Other system installs are unaffected.',
      '将把 {name} 的 bin 目录前置到「当前用户」的 PATH':
        "Prepends {name}'s bin directory to the current user's PATH",
      '，并设置 JAVA_HOME': ' and sets JAVA_HOME',
      '。\n\n新开的终端会优先使用它；系统 PATH 不会改动。':
        '.\n\nNew terminals prefer it; the system PATH is unchanged.',
      '将把 {name} 的目录从当前用户 PATH 里移除（只删我们加的那几项）。':
        "Removes {name}'s directory from the current user's PATH (only entries we added).",
      'JAVA_HOME 如果仍是工具箱设置的值，会还原为之前的设置。\n':
        'JAVA_HOME is restored to its previous value if it is still the toolbox value.\n',
      '已装的文件会保留。': 'Installed files are kept.',
      '已从用户环境移除': 'Removed from user environment',
      '没有官方入口': 'No official link available',
      '打开带环境的终端': 'Open terminal with environment',
      '撤销全部环境修改': 'Undo all environment changes',
      '将把工具箱加进用户 PATH 的所有目录移除，并还原 JAVA_HOME（如果仍是工具箱设置的）。\n\n已安装的文件会保留。':
        'Removes every toolbox directory from the user PATH and restores JAVA_HOME (if still set by the toolbox).\n\nInstalled files are kept.',
      '撤销': 'Undo',
      '已撤销': 'Undone',
      '清理安装包': 'Clean installer cache',
      '将删除已下载的安装包缓存（不影响已安装的环境；下次安装会重新下载）。':
        'Deletes downloaded installer packages (installed environments are unaffected; the next install downloads again).',
      '清理': 'Clean',
      '已清理 {n} 个安装包，释放 {size}': 'Cleaned {n} installer(s), freed {size}',
      '没有可清理的安装包': 'No installer cache to clean',
      /* 【清理结果的三种失败形态】
       * 后端会把删不掉的项放进 errors；界面按「全失败/部分失败」分别报，
       * 不能一律显示绿色成功。这三条必须与 js/tools/env-manager.js 的
       * 调用原文逐字一致（test-i18n-coverage 会逐个比对）。 */
      '清理失败：{n} 个文件无法删除（{reason}）': 'Clean failed: {n} file(s) could not be deleted ({reason})',
      '已清理 {n} 个、失败 {m} 个（{reason}）': 'Cleaned {n}, {m} failed ({reason})',
      /* R16：取消在 job id 还没拿到时的语义（此时没有可 kill 的对象，
       * 但仍表示"本次安装请求已作废"）。原条目「没有进行中的下载」随
       * 取消逻辑改造而不再使用，已删除，避免孤儿条目。 */
      '已取消本次安装': 'Install request cancelled',
      '开发环境': 'Dev Environments',
      '刷新': 'Refresh',
      '安装方式': 'Install mode',
      '只下载官方便携构建（版本与 SHA-256 固定）。默认加入当前用户环境；系统 PATH 不会被修改。需要「所有软件/安装器都能识别」的环境时，点「官方安装器」走厂商安装程序。':
        'Only official portable builds are downloaded (version and SHA-256 pinned). Adds to the current user environment by default; the system PATH is never modified. For environments that all software/installers must detect, use "Official installer".',
    },
    avinfo: {
      '已离开页面，读取已中断': 'Left the page; reading was cancelled',
      '读取媒体信息…': 'Reading media info…',
      '无法检测 FFmpeg 状态：': 'Could not check FFmpeg status: ',
      '容器信息': 'Container',
      '文件': 'File',
      '大小': 'Size',
      '时长': 'Duration',
      '总码率': 'Overall bitrate',
      '封装格式': 'Container format',
      '类型': 'Type',
      '视频': 'Video',
      '编码': 'Codec',
      '规格': 'Resolution',
      '码率': 'Bitrate',
      '需要 FFmpeg 引擎': 'FFmpeg engine required',
      '音视频信息查看依赖 ffprobe。点击下方按钮前往安装（只需一次）。': 'Media Info needs ffprobe. Click the button below to install it (one time only).',
      '前往 FFmpeg 环境安装': 'Go to FFmpeg setup',
      '拖入音视频文件查看信息': 'Drop a media file to inspect it',
      '还没有选择文件': 'No file selected yet',
      /* 第十七轮补：单位与流信息卡标题此前是裸中文 / 模板字符串 */
      ' 秒': ' s',
      '音频': 'Audio',
      ' 声道': ' channels',
      '流信息（{n} 条）': 'Streams ({n})',
    },

    audiocut: {
      '拖入或选择音频文件（可多选则取第一个）': 'Drop or choose an audio file (if several, the first is used)',
      '还没有选择音频': 'No audio selected yet',
      '剪辑参数': 'Trim settings',
      '起点（秒）': 'Start (s)',
      '从音频第几秒开始截取（0=从头）': 'Start point in seconds (0 = beginning)',
      '时长（秒）': 'Length (s)',
      '从起点开始截取的时长': 'How long to keep from the start point',
      '时长必须是非负数字（留空 = 到结尾）': 'Length must be a non-negative number (blank = to the end)',
      '淡入时长必须是非负数字（秒）': 'Fade-in length must be a non-negative number of seconds',
      '淡出时长必须是非负数字（秒）': 'Fade-out length must be a non-negative number of seconds',
      '音量增益必须在 -96 ~ 60 dB 之间': 'Gain must be between -96 and 60 dB',
      '格式': 'Format',
      '保持原格式': 'Keep original format',
      '淡入': 'Fade in',
      '淡出': 'Fade out',
      '淡入秒数（0=关闭）': 'Fade-in seconds (0 = off)',
      '淡出秒数（0=关闭）': 'Fade-out seconds (0 = off)',
      '音量增益（dB，0=不变，负值降低）': 'Gain in dB (0 = unchanged, negative lowers)',
      '增益dB': 'Gain dB',
      '开始剪辑': 'Start cutting',
      '处理中…': 'Working…',
      '剪辑完成': 'Cut finished',
      '请先选择音频': 'Choose an audio file first',
      '未安装 FFmpeg': 'FFmpeg not installed',
      '已离开页面，本次剪辑结果不再写回': 'Left the page; this result will not be written back',
      '✓ 已输出：{p}（{s}）': '✓ Saved: {p} ({s})',

      '秒数': 'Seconds',
      '音频': 'Audio',
    },

    imgstitch: {
      '添加图片': 'Add images',
      '按顺序拖入多张截图（可多选）': 'Drop screenshots in order (multi-select supported)',
      '已忽略 {n} 个非图片文件': 'Ignored {n} non-image file(s)',
      '纵向拼接 ↓': 'Stitch vertically ↓',
      '横向拼接 →': 'Stitch horizontally →',
      '上移': 'Move up',
      '下移': 'Move down',
      '保存 PNG': 'Save PNG',
      '正在拼接，请稍候': 'Stitching, please wait',
      '至少需要两张图片': 'At least two images are required',
      '无法拼接：画布超出上限': 'Cannot stitch: canvas size limit exceeded',
      '有图片无法解码：': 'Some images could not be decoded: ',
      '拼接失败：': 'Stitch failed: ',
      '已保存：': 'Saved: ',
      '<div class="field-hint">正在解码图片…</div>': '<div class="field-hint">Decoding images…</div>',
      /* 带进度的两条（数字无法整句做 key，调用方拆成「前缀 + 变量 + …」） */
      '正在解码图片 ': 'Decoding image ',
      '正在绘制 ': 'Drawing ',
      '可以这样做：\n': 'You can try: \n',
      '• 先分批拼接：每 5~10 张拼成一张，再把结果继续拼\n': '• Stitch in batches: combine every 5–10 images, then stitch the results\n',
      '• 竖向拼接时，检查是否有某张图特别高（它决定整体高度）': '• When stitching vertically, check whether one image is unusually tall (it sets the total height)',
      '• 或者先用「图片批量处理」把每张缩小一半再拼\n': '• Or use "Batch Image Processing" to halve each image first\n',

      '拼接': 'Stitch',
    },

    imgwatermark: {
      '拖入或选择要加水印的图片（可多选）': 'Drop or choose images to watermark (multi-select supported)',
      '已忽略 {n} 个非图片文件': 'Ignored {n} non-image file(s)',
      '右下': 'Bottom right',
      '左下': 'Bottom left',
      '右上': 'Top right',
      '左上': 'Top left',
      '正中': 'Center',
      '添加水印': 'Add watermark',
      '停止': 'Stop',
      '请先选择图片': 'Choose images first',
      '请输入水印文字': 'Enter the watermark text',
      '创建输出目录失败：': 'Could not create the output folder: ',
      '，失败 {n} 张': ', {n} failed',
      '已停止：已处理 {ok} 张{v}，剩余 {left} 张未处理；已输出的文件在 {dir}': 'Stopped: {ok} processed{v}, {left} left unprocessed; output files are in {dir}',
      '完成，成功 {ok} 张{v}，输出：{dir}': 'Done: {ok} succeeded{v}, output: {dir}',
      '失败明细：': 'Failure details: ',
      '选择图片': 'Choose images',
      '水印设置': 'Watermark settings',
      '文字': 'Text',
      '位置': 'Position',
      ' 字号': ' Size',
      ' 透明度%': ' Opacity %',
      '首图预览': 'First image preview',
    },

    screenshotocr: {
      '粘贴截图（Win+Shift+S 后点这里）': 'Paste screenshot (press Win+Shift+S, then click here)',
      '拖入或选择图片（PNG/JPG）': 'Drop or choose an image (PNG/JPG)',
      '剪贴板图片': 'From clipboard',
      '剪贴板中没有图片': 'No image in the clipboard',
      '已读取剪贴板截图': 'Screenshot read from clipboard',
      '开始识别': 'Start OCR',
      '识别完成': 'OCR finished',
      '✓ 识别完成（置信度 {c}%）': '✓ OCR finished (confidence {c}%)',
      '识别失败：': 'OCR failed: ',
      '识别结果将显示在这里，可直接编辑…': 'Recognised text appears here and is editable…',
      '复制结果': 'Copy result',
      '语言': 'Language',
      '仅中文（简体）': 'Chinese (Simplified) only',
      '仅英文': 'English only',
      '中文（简体）+ 英文': 'Chinese (Simplified) + English',
      '初始化 OCR 引擎（首次识别需下载语言包，请耐心等待）…': 'Initialising the OCR engine (the first run downloads a language pack, please wait)…',
      '处理中': 'Working',
      '请先提供图片': 'Provide an image first',
      '上一次识别还没结束': 'The previous OCR run is still going',
      'OCR 引擎未加载，请重启应用': 'The OCR engine did not load; please restart the app',
      'OCR 引擎加载失败：': 'Failed to load the OCR engine: ',

      '图片': 'Image',
      '识别': 'OCR',
    },

    ffmpegsetup: {
      '检测 FFmpeg…': 'Detecting FFmpeg…',
      '未找到（转换功能需要）': 'Not found (needed for conversion)',
      '✓ 已就绪': '✓ Ready',
      '安装 FFmpeg': 'Install FFmpeg',
      '一键下载安装': 'Download and install',
      '下载源': 'Download source',
      'npmmirror 国内镜像（推荐，约 59MB，含 ffprobe）': 'npmmirror mirror (recommended, ~59 MB, includes ffprobe)',
      'gyan.dev 官方 9.0.2 整合包（约 109MB）': 'gyan.dev official 9.0.2 build (~109 MB)',
      'BtbN 固定构建（约 196MB）': 'BtbN pinned build (~196 MB)',
      '下载完成，正在解压…': 'Download finished, extracting…',
      '下载中 {a} / {b} MB（{c}%）': 'Downloading {a} / {b} MB ({c}%)',
      '手动导入 ffmpeg.exe': 'Import ffmpeg.exe manually',
      '也可以从 ffmpeg.org 下载后手动导入。': 'You can also download it from ffmpeg.org and import it manually.',
      '安装位置：用户数据目录 bin 文件夹；也可手动导入。转 GIF / H.265 等完整功能由同一引擎提供。': 'Installs into the bin folder under user data; manual import also works. Advanced features like GIF and H.265 use the same engine.',
      '已导入：': 'Imported: ',
      '✓ 安装完成：': '✓ Installed: ',
      'FFmpeg 安装完成': 'FFmpeg installed',
      '移除': 'Remove',
      '移除 FFmpeg': 'Remove FFmpeg',
      '移除内置 FFmpeg': 'Remove bundled FFmpeg',
      '已移除': 'Removed',
      '移除失败': 'Remove failed',
      '将删除内置下载的 ffmpeg/ffprobe，确定？': 'This deletes the downloaded ffmpeg/ffprobe. Continue?',
      '尚未检测到 FFmpeg。安装后即可使用「音视频信息查看」「音视频格式转换」工具；': 'FFmpeg was not found. Install it to use Media Info and Media Convert; ',
      '桌面端可用': 'Available on desktop',
      '状态': 'Status',
      '版本': 'Version',
      '当前状态': 'Status',
    },

    /* 常见格式打开检查：给超级拖拽配的体检表。
     * 文案刻意避免「文件关联」「默认应用」这类词，改用「系统默认」「官网」。 */
    opencheck: {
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
    },

    /* ---- 软件库（js/tools/app-library.js）----
     * 这一页大量复用设置页的措辞（已就绪 / 未安装 / 一键安装），
     * 但英文不能照抄 settings.* —— 那边是「依赖」，这边是「软件」，
     * 文案上要能自己站住，所以单独一份域。 */
    applib: {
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
    },

    /* ---- 节日与纪念日（js/tools/festival.js）----
     * 节日名与祝福语不在这里 —— 它们是数据，跟节日表一起放在
     * lib/holidays.js（中英并排），否则加一个节日要改两个文件。 */
    festival: {
      '节日模块没有加载成功，请重启后再试。': 'The festivals module failed to load. Please restart and try again.',
      '保存失败：{e}': 'Could not save: {e}',
      '今天': 'Today',
      '未来 30 天': 'Next 30 days',
      '我的纪念日': 'My dates',
      '例如：妈妈的生日': "e.g. Mum's birthday",
      '{m} 月': 'Month {m}',
      '{d} 日': 'Day {d}',
      '添加': 'Add',
      '先给这个日子起个名字': 'Give this date a name first',
      '这一条已经在列表里了': 'That one is already in the list',
      '最多只能保存 40 条纪念日': 'You can save up to 40 dates',
      '已添加：{name}': 'Added: {name}',
      '名称': 'Name',
      '日期': 'Date',
      '纪念日按「每年这一天」重复，不需要写年份；2 月 29 日在平年按 3 月 1 日算。':
        'Dates repeat every year, so no year is needed; 29 February falls on 1 March in common years.',
      '显示': 'Display',
      '在首页顶部显示「今天是什么日子」': 'Show "what day is it" at the top of the home page',
      '首页横幅': 'Home banner',
      '只在今天确实是节日、或 7 天内有过纪念日时出现；也可以当天点「×」收起。':
        'Only appears when today is a festival or a date is within 7 days; you can also dismiss it for the day with ×.',
      '农历{m}{d}': 'Lunar {m}{d}',
      '今天不是节日。下面是最近会遇到的几个。': 'No festival today. Here is what comes next.',
      '未来 30 天没有节日，也没有纪念日。': 'No festivals or dates in the next 30 days.',
      '明天': 'Tomorrow',
      '还有 {n} 天': 'In {n} days',
      '还没有添加纪念日。上面填个名字和日期就能加。': 'No dates yet. Fill in a name and a date above.',
      '删除': 'Delete',
      '已删除': 'Deleted',
      '正在读取农历…': 'Reading the lunar calendar…',
      '读取失败：{e}': 'Could not read: {e}',
    },

    /* ---- 反馈与诊断（js/tools/feedback.js）----
     * 诊断正文的字段名在 lib/diag-report.js 里（那里要按语言整段拼装），
     * 这里只有界面上的短句 —— 两处不重复。 */
    feedback: {
      '诊断模块没有加载成功，请重启后再试。': 'The diagnostics module failed to load. Please restart and try again.',
      '发生了什么？例如：点了「开始压缩」没反应，界面也没报错。':
        'What happened? e.g. I clicked Start and nothing happened, with no error shown.',
      '正在收集诊断信息…': 'Collecting diagnostics…',
      '复制诊断文本': 'Copy report',
      '另存为 .txt': 'Save as .txt',
      '已保存：{p}': 'Saved: {p}',
      '重新采集': 'Collect again',
      '在反馈里附带诊断信息': 'Include diagnostics in the report',
      '反馈与诊断': 'Feedback & Diagnostics',
      '先说清楚遇到了什么，再把下面这段诊断一起发出来 —— 有版本和引擎状态，才能判断是不是环境问题。':
        'Describe what happened first, then send the report below — version and engine state decide whether this is an environment problem.',
      '类型': 'Type',
      '诊断信息': 'Diagnostics',
      '附带诊断': 'Include diagnostics',
      '这段文字里不含用户名与主机名；路径中的账户名会被替换成 %USER%。':
        'This text contains no user or host name; account names in paths become %USER%.',
      '（未填写描述）': '(no description)',
    },
    jwt: {
      '粘贴 JWT（可带 Bearer 前缀）…': 'Paste a JWT (Bearer prefix allowed)…',
      'HMAC 密钥原文，或 RS/ES 公钥 PEM / JWK…': 'HMAC secret text, or RS/ES public key PEM / JWK…',
      '当前时间': 'Current time',
      '状态：已过期': 'Status: expired',
      '状态：尚未生效': 'Status: not yet valid',
      '状态：未设置 exp（不过期）': 'Status: no exp claim (does not expire)',
      '状态：有效（未过期）': 'Status: valid (not expired)',
      'JWT 模块未加载': 'JWT module is not loaded',
      '✓ 解析通过 · {alg}': '✓ Decoded · {alg}',
      '✗ 解析失败：{e}': '✗ Decode failed: {e}',
      '请先解析一个有效的 JWT': 'Decode a valid JWT first',
      '请输入验签密钥': 'Enter the verification key',
      '验证中…': 'Verifying…',
      '签名验证通过': 'Signature verified',
      '不支持的签名算法：{alg}': 'Unsupported signature algorithm: {alg}',
      '令牌声明的算法与预期不一致': 'The token algorithm does not match the expected one',
      '令牌没有签名段': 'The token has no signature segment',
      '签名不匹配：密钥不对，或令牌被篡改': 'Signature mismatch: wrong key or the token was modified',
      '验签失败：{e}': 'Verification failed: {e}',
      '算法：{alg}': 'Algorithm: {alg}',
      '示例生成失败：{e}': 'Could not generate the example: {e}',
      '令牌': 'Token',
      '解析': 'Decode',
      '验证签名': 'Verify signature',
      '示例': 'Example',
      'Header': 'Header',
      'Payload': 'Payload',
      '复制 Header': 'Copy header',
      '复制 Payload': 'Copy payload',
      '时间与状态': 'Times and status',
      '验签密钥': 'Verification key',
    },
    subnet: {
      '输入 IP 或 CIDR，例如 192.168.1.10/24 或 2001:db8::/32': 'Enter an IP or CIDR, e.g. 192.168.1.10/24 or 2001:db8::/32',
      '请输入要计算的 IP 或 CIDR': 'Enter the IP or CIDR to calculate',
      '子网计算模块未加载': 'Subnet calculator module is not loaded',
      '地址': 'Address',
      '前缀长度': 'Prefix length',
      '子网（CIDR）': 'Subnet (CIDR)',
      '子网掩码': 'Subnet mask',
      '通配符掩码': 'Wildcard mask',
      '网络地址': 'Network address',
      '广播地址': 'Broadcast address',
      '首个可用地址': 'First usable address',
      '末个可用地址': 'Last usable address',
      '可用主机数': 'Usable hosts',
      '地址总数': 'Total addresses',
      '二进制地址': 'Binary address',
      '二进制掩码': 'Binary mask',
      '二进制网络': 'Binary network',
      '✓ 计算完成 · IPv{family} /{prefix}': '✓ Calculated · IPv{family} /{prefix}',
      '输入': 'Input',
      '计算': 'Calculate',
      'IPv4 示例': 'IPv4 sample',
      'IPv6 示例': 'IPv6 sample',
      '复制 CIDR': 'Copy CIDR',
      '请先计算': 'Calculate first',
      '结果': 'Result',
    },
    cron: {
      '5 段 Cron：分 时 日 月 周，例如 0 9 * * 1-5': '5-field cron: minute hour day month weekday, e.g. 0 9 * * 1-5',
      '请输入 Cron 表达式': 'Enter a cron expression',
      'Cron 解析模块未加载': 'Cron parser module is not loaded',
      '表达式': 'Expression',
      '分钟': 'Minute',
      '小时': 'Hour',
      '日': 'Day',
      '月': 'Month',
      '周': 'Weekday',
      '✓ 解析通过 · 接下来 {n} 次触发': '✓ Parsed · next {n} runs',
      '✓ 解析通过，但未来 9 年内没有匹配时间': '✓ Parsed, but no matching time in the next 9 years',
      '显示次数': 'Show',
      '解析': 'Parse',
      '每 15 分钟': 'Every 15 minutes',
      '工作日 9 点': 'Weekdays at 9:00',
      '展开结果': 'Expanded fields',
      '接下来触发时间（本地时区）': 'Next run times (local time zone)',
      '日与周同时受限时按“或”匹配（Vixie cron 语义）；支持 @hourly 等宏。': 'When both day and weekday are restricted they match with OR (Vixie cron); macros such as @hourly are supported.',
    },
    diskhealth: {
      '本机取不到': 'Not available on this machine',
      '这个工具能告诉你什么': 'What this tool tells you',
      '系统自己怎么看这些磁盘（健康状态、运行状态），以及「如果能读到」的话，厂商上报的温度、通电时长、已用寿命、读写错误。': 'How Windows reports these disks (health and operational status), plus manufacturer-reported temperature, power-on hours, wear and read/write errors when they can be read.',
      '重要：很多机器上根本读不到 SMART 明细 —— SATA 盘需要特定驱动接口、厂商驱动可能拦截读取、外置 USB 盘通常不支持、普通权限也可能被系统策略挡住。这些情况下本工具会明确写「本机取不到」，不会显示 0，也不会给你算一个健康度。没有数据 ≠ 磁盘健康。': '⚠ Important: on many machines SMART details cannot be read at all — SATA disks need specific driver interfaces, vendor drivers may block reads, external USB disks usually do not support it, and standard user permissions may be blocked by system policy. In those cases this tool says "Not available on this machine" instead of showing 0 or inventing a health score. No data ≠ healthy disk.',
      '想知道真实寿命，最可靠的办法是用硬盘厂商自家工具（如三星 Magician、西数 Dashboard）或用管理员权限下的 CrystalDiskInfo。': 'For a reliable lifespan reading, use the drive maker\'s own tool (e.g. Samsung Magician, WD Dashboard) or CrystalDiskInfo running as administrator.',
      '读取磁盘健康': 'Read disk health',
      '读取中…': 'Reading…',
      '读取失败': 'Read failed',
      '数据可用性': 'Data availability',
      '想再试一次？用「以管理员身份运行」重启本程序后重新读取。': 'Want to retry? Restart this app with "Run as administrator" and read again.',
      '没有枚举到物理磁盘': 'No physical disks found',
      '若你能在「磁盘管理」里看到磁盘，可能是存储驱动异常。': 'If you can see disks in Disk Management, the storage driver may be misbehaving.',
      '（未知型号）': '(Unknown model)',
      '读数正常': 'Readings normal',
      '值得注意': 'Worth attention',
      '可能有问题': 'Possible problem',
      '无法评估': 'Cannot assess',
      '项目': 'Item',
      '值': 'Value',
      '型号': 'Model',
      '介质类型': 'Media type',
      '接口': 'Interface',
      '容量': 'Capacity',
      '系统健康状态': 'System health status',
      '运行状态': 'Operational status',
      '温度': 'Temperature',
      '通电时长': 'Power-on hours',
      '{h} 小时（约 {d} 天）': '{h} hours (about {d} days)',
      '已用寿命': 'Wear used',
      '累计读错误': 'Read errors',
      '累计写错误': 'Write errors',
      '启停次数': 'Start/stop count',
      '无': 'None',
      '结论': 'Conclusion',
      '寿命估算': 'Lifespan estimate',
      '没有寿命估算：本机读不到厂商上报的磨损百分比。任何在此情况下给出的「剩余 X%」都是猜的。': 'No lifespan estimate: the manufacturer-reported wear percentage cannot be read on this machine. Any "remaining X%" given in this situation would be a guess.',
      '本机取不到：{list}': 'Not available on this machine: {list}',
      '、': ', ',
      '读取': 'Read',
    },
    videoframes: {
      '已离开页面，本次截帧结果不再写回': 'Left the page; this frame extraction result will not be written back',
      '拖入或选择视频文件': 'Drop or choose a video file',
      '还没有选择视频': 'No video selected yet',
      '视频': 'Video',
      '抽单帧（指定时间点）': 'Extract one frame (at a timestamp)',
      '按间隔批量导出帧序列': 'Export a frame sequence at an interval',
      '时:分:秒 或 秒数': 'HH:MM:SS or seconds',
      '每 N 秒导出一帧': 'Export one frame every N seconds',
      '最多导出帧数': 'Maximum number of frames',
      '原尺寸': 'Original size',
      '限制宽度（px）': 'Limit width (px)',
      '开始截帧': 'Start extracting',
      '请先选择视频': 'Choose a video first',
      '未安装 FFmpeg': 'FFmpeg is not installed',
      '宽度必须是正整数（留空 = 原尺寸）': 'Width must be a positive integer (leave blank for original size)',
      '✗ 打开目录选择框失败：{e}': '✗ Failed to open the directory picker: {e}',
      '打开目录选择框失败': 'Failed to open the directory picker',
      '处理中…': 'Processing…',
      '✓ 已导出：{first}': '✓ Exported: {first}',
      '✓ 帧序列 {count} 张已导出到 {outDir}': '✓ Frame sequence ({count} frames) exported to {outDir}',
      '（另有 {n} 张上次导出的同名帧被覆盖）': ' ({n} frames from the previous export were overwritten)',
      '截帧完成': 'Frame extraction complete',
      '参数': 'Parameters',
      '模式': 'Mode',
      '时间点': 'Timestamp',
      '间隔（秒）': 'Interval (s)',
      '最多': 'Max',
      '宽度': 'Width',
    },
  };

  /**
   * 取工具页文案。
   * @param {string} domain TOOL_TEXT 里的域
   * @param {string} zh 中文原文（同时也是查表键）
   * @param {Object} [vars] 插值变量，例如 { p: path }
   * @returns {string}
   */
  function tt(domain, zh, vars) {
    const lang = (root.i18n && root.i18n.lang) || 'zh';
    /* 中文模式早退：返回调用点字面量本身。
     * 这不是优化，是「中文下零行为改动」的保证 —— 即使表里哪条中文写错了，
     * 中文界面也完全不受影响。 */
    if (lang !== 'en') return subst(zh, vars);
    const dict = TOOL_TEXT[domain];
    const en = dict && dict[zh];
    /* 漏翻回退中文：宁可看到一条中文，也不要空白/undefined/键名。 */
    return subst(en == null ? zh : en, vars);
  }

  function subst(s, vars) {
    if (!vars) return s;
    return String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));
  }

  /** 该域是否有这条英文（测试与未来的覆盖率统计用）。 */
  function has(domain, zh) {
    return !!(TOOL_TEXT[domain] && TOOL_TEXT[domain][zh]);
  }

  const api = { t: tt, has, TOOL_TEXT };

  /* 这是**渲染层专用**文件（放在 js/ 下、由 index.html 的 <script> 加载），
   * 所以刻意不写 CommonJS 分支 —— 写了反而会被 ESLint 报 no-undef
   * （js/ 那套环境里没有 module）。测试要跑这份真实现时用 vm 沙箱
   * （见 scripts/test-tool-i18n.js），沙箱里读 root.ToolI18n 就够了。 */
  root.ToolI18n = api;
  /* 同时挂一个全局简写：工具文件里写 TT('qr', '保存 PNG') 比
   * window.ToolI18n.t('qr', …) 短得多，而这在工具里会出现几百次。 */
  if (!root.TT) root.TT = tt;
})(typeof window !== 'undefined' ? window : globalThis);
