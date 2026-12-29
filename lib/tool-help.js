'use strict';
/* 由 src-node 的 TypeScript 源码编译生成，请改源文件后运行 npm run build:ts。 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root["ToolHelp"] = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const exports = {};
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports._HELP = void 0;
  exports.has = has;
  exports.get = get;
  exports.ids = ids;
  exports.count = count;
  const HELP = {
      /* ---- 系统与硬件 ---- */
      'hw-info': {
          zh: '一次性列出本机硬件：CPU 型号与核心数、内存条容量与频率、每块硬盘的型号与接口、显卡、主板、网卡和电池健康度。全部读自系统接口，不联网。适合在重装系统、换驱动或卖二手之前留一份底档。',
          en: 'Lists this machine\'s hardware in one place: CPU model and cores, memory modules, each drive\'s model and interface, GPU, motherboard, network adapters and battery health. Everything is read from system interfaces with no network access. Useful before reinstalling Windows, swapping drivers or selling the machine.',
      },
      'monitor': {
          zh: '实时画出 CPU 与内存占用曲线，并显示各磁盘的已用空间。超过阈值会变色提醒，适合在电脑变卡时先看一眼是不是某个进程或某块盘满了。它只读数据，不做任何优化动作。',
          en: 'Draws live CPU and memory curves and shows used space per drive. Values above the threshold change colour, which makes it a good first stop when the machine feels slow. It only reads data and never changes anything.',
      },
      'process-manager': {
          zh: '按名称搜索进程、按 CPU/内存排序、查看可执行文件路径，并可一键结束进程。结束系统关键进程会导致蓝屏或数据丢失，工具对系统进程有保护；不确定时先看路径再动手。',
          en: 'Search processes by name, sort by CPU or memory, inspect the executable path and end a process with one click. Killing critical system processes can blue-screen the machine or lose data, so system processes are protected; check the path before acting.',
      },
      'autostart': {
          zh: '列出开机自启项并可禁用或删除注册表里的条目；启动文件夹、计划任务与自启服务只做只读汇总，不提供修改。想让开机变快时，先禁用而不是删除，方便随时恢复。',
          en: 'Lists startup entries and lets you disable or delete registry entries; the Startup folder, scheduled tasks and auto-start services are summarised read-only. When speeding up boot, disable rather than delete so you can restore later.',
      },
      'disk-analyze': {
          zh: '扫描一个目录，按体积找出最大的文件与文件夹，并可逐层下钻看是哪一层占地方。整个过程只读，不删除也不移动任何文件；扫描大分区需要几分钟，可随时取消。',
          en: 'Scans a directory and ranks the largest files and folders, with drill-down to see which level eats the space. The scan is read-only: nothing is deleted or moved. Large volumes take a few minutes and can be cancelled whenever you like.',
      },
      'junk-clean': {
          zh: '扫描临时文件、各类缓存、安装包与系统日志，勾选后一键清理，含回收站。本应用自己产生的临时文件在 24 小时内保留，避免清理掉正在进行的工作。删除不可撤销，勾选前先看清单。',
          en: 'Scans temporary files, caches, installers and system logs, then removes what you tick, including the Recycle Bin. Temporary files created by this app within the last 24 hours are kept so in-flight work is not destroyed. Deletion cannot be undone, so read the list before confirming.',
      },
      'op-history': {
          zh: '集中查看通过本工具箱改动过的系统设置（Hosts、开机自启、右键菜单等），最多保留 40 条。点「撤销」会恢复到改动前的状态并需要确认；「清除记录」只清列表，不会改回已生效的设置。',
          en: 'Shows system settings changed through this toolbox (hosts, startup apps, context menus and more), keeping the latest 40 entries. Undo restores the previous state after confirmation; Clear history only empties the list and does not revert settings already applied.',
      },
      'restore-points': {
          zh: '查看、创建与清理系统还原点。清理需要先在设置里开启高危能力，删除后无法恢复。建议在装驱动或改系统设置之前先创建一个还原点，出问题可以回退。',
          en: 'View, create and clean up system restore points. Cleaning requires the dangerous capability to be enabled in Settings and cannot be undone. Create one before installing drivers or changing system settings so you can roll back.',
      },
      'empty-dir-clean': {
          zh: '递归扫描指定路径下的所有空文件夹并删除。空目录本身不占空间，但会让项目树和备份变得杂乱；注意有些程序依赖空目录存在（如某些构建产物目录），删除前确认路径。',
          en: 'Recursively finds and deletes every empty folder under a path. Empty directories take no space but clutter project trees and backups; note that some programs expect certain empty directories to exist, so check the path first.',
      },
      'quick-ops': {
          zh: '把锁屏、休眠、重启、关机、清空回收站与清空剪贴板收在一处。重启与关机会立刻结束所有未保存的工作，系统会照常弹出保存提示；清空回收站与剪贴板不可撤销。',
          en: 'Collects lock, sleep, restart, shut down, empty Recycle Bin and clear clipboard in one place. Restart and shutdown end unsaved work immediately, though Windows still shows its usual save prompts; emptying the Recycle Bin and clipboard cannot be undone.',
      },
      'ctxmenu-manage': {
          zh: '列出文件与文件夹右键菜单里的扩展项，可禁用冗余项，随时恢复原状。修改的是当前用户注册表，不影响其他账户；想找回某项时在同一列表里重新启用即可。',
          en: 'Lists the extra entries in the file and folder context menus, lets you disable the ones you do not need and restore them whenever you like. It edits the current user\'s registry only; re-enable an entry in the same list to get it back.',
      },
      'win-classic-menu': {
          zh: '在 Windows 11 上一键切回 Windows 10 风格的经典右键菜单，可随时还原。切换后资源管理器需要重启才会生效，工具会提示并可代为重启。',
          en: 'Switches Windows 11 back to the Windows 10 style context menu with one click, and restores it just as easily. Explorer must restart for the change to show; the tool tells you and can restart it for you.',
      },
      'window-manager': {
          zh: '列出当前所有窗口，可置顶或取消置顶、调节透明度、置底。适合一边看教程一边操作，或把参考窗口钉在最上层。置底不会关闭窗口，只是把它放到其他窗口下面。',
          en: 'Lists every open window and lets you pin or unpin it, change its opacity or send it to the bottom. Handy when following a tutorial or keeping a reference window on top. Sending to the bottom does not close the window.',
      },
      'services-power': {
          zh: '查看并启停 Windows 服务、切换电源计划。启停服务需要管理员权限，改错服务可能导致网络、声音或登录异常；不确定用途时只看不改，切换电源计划则是安全的。',
          en: 'View and start or stop Windows services and switch power plans. Starting and stopping services needs administrator rights, and touching the wrong service can break networking, audio or sign-in; when unsure, just read. Switching power plans is safe.',
      },
      'scheduler': {
          zh: '定时执行关机、重启、睡眠、锁屏或提醒，倒计时精确到秒，可随时取消。适合「下载完就关机」这类场景；任务在后台运行，关掉本窗口不会取消已排好的任务。',
          en: 'Schedules shutdown, restart, sleep, lock or a reminder with second-level precision, cancellable whenever you like. Good for "shut down when the download finishes"; the job runs in the background, so closing this window does not cancel it.',
      },
      'win-layout': {
          zh: '把多个窗口一次摆成左右分屏、四宫格或层叠，可排除本应用自身。适合双屏办公或并排对比两个文档；窗口数量少于布局格数时，多余的格子留空。',
          en: 'Arranges several windows into a split screen, a four-up grid or a cascade, optionally excluding this app. Useful for dual-monitor work or comparing two documents side by side; if there are fewer windows than cells, the extra cells stay empty.',
      },
      'disk-health': {
          zh: '读取磁盘的 SMART 健康状态与寿命读数（如通电时间、坏道计数）。本机取不到的项目会明确标注为未知，不编造数据；机械盘与固态盘的指标含义不同，数值异常时先备份。',
          en: 'Reads SMART health and lifetime counters such as power-on hours and reallocated sectors. Anything this machine cannot read is explicitly marked unknown rather than invented; HDD and SSD metrics mean different things, so back up first when a value looks wrong.',
      },
      /* ---- 文件与目录 ---- */
      'batch-rename': {
          zh: '给一批文件统一加前缀后缀、编序号、查找替换、正则替换、改大小写，先预览再执行。预览是必须的一步：正则写错会一次性改坏几十个文件名，执行后只能用撤销记录或手动改回。',
          en: 'Adds prefixes or suffixes, numbers files, does find/replace, regex replace and case changes across a batch, with a preview before anything runs. The preview matters: a wrong regex can mangle dozens of names at once, and undo means editing them back by hand.',
      },
      'batch-ext': {
          zh: '批量修改指定目录下文件的扩展名，可限定只匹配某些后缀。改后缀不会转换文件内容，把 .jpg 改成 .png 得到的仍是一张 JPEG；只在整理命名时使用。',
          en: 'Changes file extensions under a directory in bulk, optionally limited to certain suffixes. Renaming an extension does not convert the content: a .jpg renamed to .png is still a JPEG. Use it for tidying names only.',
      },
      'file-crypt': {
          zh: '用 AES-256-GCM 做本地认证加密，密码经 scrypt 派生，兼容旧版加密文件解密。密码忘了就解不开，没有后门；加密文件头部带校验，改动一个字节都会解密失败并报出错误。',
          en: 'Local authenticated encryption with AES-256-GCM; the password is derived with scrypt, and files from the old format can still be decrypted. A forgotten password means the data is gone: there is no backdoor. The header is authenticated, so tampering fails loudly instead of yielding garbage.',
      },
      'file-split': {
          zh: '把大文件按大小拆成多个分片，并生成清单；合并时按清单还原成原文件。分片与清单要放在一起传输，缺任何一片都无法合并；合并前会校验每片的哈希。',
          en: 'Splits a large file into parts of a chosen size plus a manifest, and merges them back from that manifest. Parts and manifest must travel together: a missing part makes the merge impossible. Each part\'s hash is verified before merging.',
      },
      'dedupe': {
          zh: '按内容 MD5、名称或大小扫描重复文件，支持勾选后批量删除。按内容判断最可靠，按名称或大小会误伤同名不同内容或体积恰好相同的文件。删除不可撤销，建议先移到回收站。',
          en: 'Finds duplicate files by content MD5, name or size and deletes the ones you tick. Content matching is the reliable mode; name or size can hit different files that merely share a name or a size. Deletion cannot be undone, so consider moving to the Recycle Bin first.',
      },
      'zip-tool': {
          zh: 'ZIP 压缩与解压。不支持密码与分卷，需要加密或分卷请改用「7z 压缩包」。解压时会检查压缩包内的路径，防止条目把文件写到目标目录之外。',
          en: 'Creates and extracts ZIP archives. Passwords and multi-volume archives are not supported here; use the 7z tool for those. Extraction validates entry paths so an archive cannot write outside the destination folder.',
      },
      'archive-7z': {
          zh: '7z 格式压缩与解压，支持密码加密与分卷；检测到系统装了 7-Zip 时可处理更多格式。加密分卷的密码同样没有找回途径；解压时同样有路径守卫。',
          en: 'Compresses and extracts 7z archives with password protection and multi-volume support; more formats are available when 7-Zip is installed. A forgotten password cannot be recovered, and extraction is path-guarded as well.',
      },
      'global-search': {
          zh: '全盘秒搜文件名：优先用 NTFS 索引（需管理员）、其次 es.exe、最后退回快速扫描。第一次建索引要等一会儿，之后搜索几乎即时。搜的是文件名，不是文件内容。',
          en: 'Instantly searches file names across all drives: NTFS index first (needs administrator), then es.exe, then a fast scan as fallback. Building the index takes a while the first time, after which searches are nearly instant. It searches names, not contents.',
      },
      'content-search': {
          zh: '在目录里按文本或正则搜文件内容，逐行匹配实时流出，自动跳过二进制文件。适合在源码或日志里找某个关键字；大目录会持续占用磁盘读取，可随时停止。',
          en: 'Searches file contents by text or regex inside a directory, streaming matches line by line and skipping binary files automatically. Ideal for finding a keyword in source code or logs; large trees keep the disk busy, and you can stop whenever you like.',
      },
      'file-unlock': {
          zh: '文件删不掉、提示被占用时，用 Windows Restart Manager 查出是哪个进程占着它，并可一键结束该进程解锁。结束进程会让它未保存的工作丢失，先看清进程名再决定。',
          en: 'When a file refuses to delete because it is in use, Windows Restart Manager identifies the holding process and you can end it to release the file. Ending a process discards its unsaved work, so read the process name before acting.',
      },
      'open-check': {
          zh: '检查 PDF、Word、视频、压缩包等常见格式有没有对应软件，并说明把文件拖进本应用时会怎么处理：直接用已装软件、提示安装、交给系统默认程序，还是只能去官网。只检查推荐软件，不会自动安装或打开文件；电脑里其他能打开该格式的程序不会列出。',
          en: 'Checks whether this PC has software for common formats such as PDF, Word, video and archives, and explains what happens when the file is dropped here: open with an installed app, offer to install, fall back to the system default, or point to the official website. Only recommended apps are checked; nothing is installed or opened, and other apps that can open the format are not listed.',
      },
      'hash-tool': {
          zh: '计算 MD5 / SHA1 / SHA256 / SHA512，支持拖入文件或直接算文本。用来核对下载的文件是否完整：把官方给的哈希值和这里算出来的逐字比对即可。',
          en: 'Computes MD5, SHA1, SHA256 and SHA512 for dropped files or typed text. Use it to verify a download: compare the publisher\'s hash with the one computed here character by character.',
      },
      'dir-move': {
          zh: '把大目录搬到别的盘，并在原位置建立目录联接，路径不变而空间腾出来。搬完后原路径仍可正常访问，但原盘上会留下一个联接；不要手动删除它，否则入口就没了。',
          en: 'Moves a large directory to another drive and leaves a directory junction behind, so the path keeps working while space is freed. The original path still resolves afterwards, but the source drive now holds a junction: do not delete it by hand or the entry point disappears.',
      },
      'link-doctor': {
          zh: '扫描目录里的目录联接与符号链接，找出失效的、指向系统目录的、成环的链接。删除链接本身不会删除目标内容，但指向系统目录的链接一旦被当作普通目录递归处理，可能误删系统文件，所以先看清单。',
          en: 'Scans junctions and symbolic links in a directory and reports broken ones, ones pointing into system folders and loops. Deleting a link does not delete its target, but a link into a system folder treated as a normal directory can cause real deletions, so read the list first.',
      },
      'acl-repair': {
          zh: '文件删不掉、提示拒绝访问时，查清缺哪条权限，并可取得所有权后修复。取得所有权与改权限需要管理员权限；改错会让文件对其他程序不可见，执行前先确认目标路径。',
          en: 'When a file cannot be deleted because access is denied, this shows which permission is missing and can take ownership to repair it. Taking ownership and editing permissions needs administrator rights; a wrong change can hide files from other programs, so confirm the path first.',
      },
      'scheduled-backup': {
          zh: '按计划把目录复制到备份位置：全量保留带时间戳的快照，可选增量；中途失败不会留下半套备份。备份盘要有足够空间，任务在后台运行，可随时暂停或取消。',
          en: 'Copies a directory to a backup location on a schedule: full runs keep timestamped snapshots, incremental runs are optional, and a failed run never leaves half a backup. The destination needs enough space; jobs run in the background and can be paused or cancelled.',
      },
      /* ---- 文本与编码 ---- */
      'radix': {
          zh: '2/8/10/16 进制互转，支持任意大数（BigInt），不会因为超出 53 位精度而算错。输入非法字符会直接报错而不是当成 0。',
          en: 'Converts between base 2, 8, 10 and 16 with arbitrary-precision integers, so values beyond 53 bits stay exact. Invalid characters are reported instead of silently treated as zero.',
      },
      'timestamp': {
          zh: '时间戳与日期双向转换，支持秒与毫秒、UTC 与本地时区。粘进去的数字先看单位：10 位是秒、13 位是毫秒，选错会差出 1000 倍。',
          en: 'Converts between timestamps and dates in both directions, in seconds or milliseconds, in UTC or local time. Check the unit first: 10 digits means seconds, 13 means milliseconds, and picking wrong is off by a factor of 1000.',
      },
      'unit-convert': {
          zh: '长度、重量、面积、体积、存储、时间、速度与温度换算。温度是带偏移的换算（不是纯比例），换算结果保留有限小数位；存储单位按 1024 进制。',
          en: 'Converts length, weight, area, volume, storage, time, speed and temperature. Temperature uses an offset rather than a pure ratio, results keep a limited number of decimals, and storage units use 1024-based steps.',
      },
      'calculator': {
          zh: '计算数学表达式，支持函数、常量与历史记录。可直接粘贴一整段算式；除以零、括号不匹配会明确报错而不是返回 0。',
          en: 'Evaluates mathematical expressions with functions, constants and a history list. You can paste a whole formula at once; division by zero or unbalanced brackets raise a clear error instead of returning 0.',
      },
      'json-format': {
          zh: 'JSON 压缩、格式化、校验与树形展开查看。校验失败时会指出出错位置附近的内容，方便定位少了引号或多了逗号的地方。',
          en: 'Minifies, pretty-prints and validates JSON, with a collapsible tree view. On a parse error it points near the offending position, which makes a missing quote or a stray comma easy to find.',
      },
      'regex-test': {
          zh: '正则匹配测试、分组提取、批量替换，附带常用模板。写正则时先用这里的实时高亮确认匹配范围；注意贪婪与懒惰量词的区别，它决定匹配到多长。',
          en: 'Tests regex matching, extracts groups and does bulk replacement, with a set of common templates. Use the live highlighting to confirm what the pattern actually matches, and watch greedy versus lazy quantifiers: they decide how much text is consumed.',
      },
      'jwt-debug': {
          zh: '解析 JWT 的 Header 与 Payload，并用 WebCrypto 本地校验 HS/RS/PS/ES 签名；拒绝 alg=none。只读本地输入，不发送到网络，也不保存密钥。',
          en: 'Decodes JWT headers and payloads and verifies HS/RS/PS/ES signatures locally with WebCrypto; rejects alg=none. Input and keys stay local and are never sent over the network.',
      },
      'cron-parser': {
          zh: '解析 5 段 Cron 表达式并列出接下来若干次触发时间，帮助确认表达式是否符合预期。支持常见预设；时区按本机本地时间计算。',
          en: 'Parses 5-field cron expressions and lists the next few fire times to confirm the schedule. Includes common presets and evaluates times in the local timezone.',
      },
      'base64': {
          zh: 'Base64 与文本实时互转，支持中文（按 UTF-8）与文件安全字符集。Base64 只是编码不是加密，谁都能还原；不要用它保护敏感内容。',
          en: 'Converts between Base64 and text live, handles non-ASCII via UTF-8 and offers a file-safe alphabet. Base64 is encoding, not encryption: anyone can decode it, so never use it to protect sensitive data.',
      },
      'url-codec': {
          zh: 'URL 百分号编码与解码，可选 encodeURIComponent 或全量编码。中文与空格是常见坑：全量编码会把 : / ? 也转掉，直接拼进地址栏会打不开。',
          en: 'Percent-encodes and decodes URLs, with a choice between encodeURIComponent and full encoding. Chinese text and spaces are the usual pitfalls, and full encoding also escapes : / ?, which breaks a URL pasted into the address bar.',
      },
      'unicode-convert': {
          zh: '文本与 \\uXXXX 转义序列互转，支持把中文转成 Unicode 转义。适合在只允许 ASCII 的配置文件里放中文，或排查乱码到底出在哪个字符上。',
          en: 'Converts between text and \\uXXXX escape sequences, including Chinese to Unicode escapes. Useful for putting non-ASCII text into ASCII-only config files, or for finding which character causes mojibake.',
      },
      'html-entity': {
          zh: 'HTML 特殊字符转义与还原，防止把用户输入当标签执行（XSS）。要往网页里插一段不可信文本时，先在这里转义再贴。',
          en: 'Escapes and unescapes HTML special characters, which prevents injected text from being treated as markup (XSS). Escape untrusted text here before embedding it in a page.',
      },
      'hex-ascii': {
          zh: '文本与十六进制字节互转，按 UTF-8 编码（不是 GBK），支持自定义分隔符。看抓包或二进制头时用它对照；中文会占三个字节。',
          en: 'Converts between text and hex bytes using UTF-8 (not GBK), with a configurable separator. Use it when reading packet captures or binary headers; non-ASCII characters take three bytes each.',
      },
      'text-batch': {
          zh: '去空行、去重、排序、反转、增删前后缀、拆分与合并，一步到位。处理前先看预览：排序与去重会打乱原有顺序，对有意义的日志要慎用。',
          en: 'Removes blank lines, de-duplicates, sorts, reverses, adds or strips prefixes and suffixes, splits and joins in one step. Check the preview first: sorting and de-duplication destroy the original order, which matters for logs.',
      },
      'text-stats': {
          zh: '统计字符数、字数、行数与词频。写论文或投稿前用它确认字数口径；中英文混排时「字数」与「字符数」差别很大。',
          en: 'Counts characters, words, lines and word frequency. Use it to confirm which counting rule applies before submitting; for mixed Chinese and English text, "words" and "characters" differ a lot.',
      },
      'case-convert': {
          zh: '全大写、全小写、首字母大写，以及驼峰与下划线互转。改代码标识符时用它统一风格，避免手改漏掉一处。',
          en: 'Converts to upper case, lower case, title case, and between camelCase and snake_case. Handy for unifying identifier style without missing an occurrence.',
      },
      'zh-convert': {
          zh: '简体中文与繁体中文互转，用 OpenCC 本地引擎，离线可用。转换按词库做词级替换，专有名词可能需要人工校正。',
          en: 'Converts between Simplified and Traditional Chinese with the local OpenCC engine, fully offline. It works at word level from a dictionary, so proper nouns may still need a human pass.',
      },
      'csv-json': {
          zh: 'CSV 与 JSON 表格互转，支持自定义分隔符与表头。CSV 里含逗号或换行的字段必须用引号包起来，否则会被切成两列。',
          en: 'Converts between CSV and JSON tables with a configurable delimiter and header handling. Fields containing commas or newlines must be quoted in the CSV, or they get split into extra columns.',
      },
      'mojibake-fix': {
          zh: '粘贴乱码自动猜编码并给出可读结果，也能直接分析整个文件的真实编码。修乱码的关键是猜对原始编码，工具会列出候选并给出置信度。',
          en: 'Guesses the encoding of pasted mojibake and produces readable text, and can analyse a whole file\'s real encoding. Fixing mojibake is all about guessing the original encoding, so the tool lists candidates with confidence.',
      },
      'diff-tool': {
          zh: '两个文本或代码文件逐行对比，高亮新增与删除。适合改配置前后对照；它按行比较，行内细微改动会显示为整行替换。',
          en: 'Compares two text or code files line by line with additions and deletions highlighted. Good for before/after config changes; it is line-based, so a tiny in-line edit shows as a whole-line replacement.',
      },
      'diff3': {
          zh: '以基准版本为中心并排看两处改动，冲突行标红。用来解决「同一处被两边都改了」的合并冲突：先看基准，再逐块决定留哪边。',
          en: 'Shows two sets of changes side by side around a base version, with conflicting lines marked red. Use it to resolve merge conflicts where both sides touched the same place: read the base, then decide block by block.',
      },
      /* ---- 网络 ---- */
      'subnet-calc': {
          zh: '计算 IPv4/IPv6 CIDR 的网络地址、广播地址、掩码、可用主机数与二进制表示。输入地址或网段即可实时计算，适合规划局域网与排查网段配置。',
          en: 'Computes network address, broadcast, masks, usable hosts and binary form for IPv4/IPv6 CIDR subnets. Enter an address or CIDR to plan LAN segments or check subnet configuration.',
      },
      'net-info': {
          zh: '查看内网 IP、网关、DNS、MAC、DHCP 状态与公网 IP。公网 IP 查询需要联网，其余读本机配置；换网卡或改网络后刷新即可看到新值。',
          en: 'Shows the LAN IP, gateway, DNS, MAC address, DHCP status and public IP. The public IP lookup needs network access while the rest reads local configuration; refresh after changing adapters or networks.',
      },
      'ping-test': {
          zh: '连续 Ping 并统计丢包率、画出延迟曲线。用来判断「是网断了还是只是慢」：丢包率稳定为 0 而延迟高，通常是链路远或被限速。',
          en: 'Pings continuously, reports packet loss and draws a latency curve. It answers "is the network down or just slow": zero loss with high latency usually means a long path or throttling.',
      },
      'tracert': {
          zh: 'Traceroute 路径追踪，展示每一跳的延迟。用来定位卡在哪一段：某一跳延迟陡增而之后恢复正常，多半是那一跳的设备或链路问题。',
          en: 'Traceroute shows the latency of every hop. Use it to find where the path stalls: a sharp jump at one hop that recovers afterwards usually points at that hop\'s device or link.',
      },
      'port-occupy': {
          zh: '查询本机某个端口被哪个进程占用，可一键结束释放端口。启动本地服务报「端口已被占用」时先用它查是谁；结束进程前确认不是正在用的程序。',
          en: 'Finds which local process holds a port and can end it to free the port. Use it when a local server refuses to start with "port in use"; confirm the process is not something you need before ending it.',
      },
      'port-test': {
          zh: '测试远程主机的指定端口是否开放。用来确认防火墙或服务是否放行；连接被拒绝与超时是两回事：拒绝说明有人应答，超时多半是被丢掉。',
          en: 'Tests whether a given port on a remote host is open. Useful for checking firewalls and services; "refused" and "timeout" mean different things: refused means something answered, timeout usually means packets were dropped.',
      },
      'port-scan': {
          zh: '扫描本机或指定主机的开放端口与常见服务。只扫自己有权扫描的机器；扫描他人主机可能违反当地规定或触发告警。',
          en: 'Scans open ports and common services on this machine or a given host. Only scan machines you are allowed to scan; scanning others may break local rules or trigger alarms.',
      },
      'hosts-edit': {
          zh: '快速编辑系统 Hosts 文件，支持备份与还原。写入需要管理员权限；改 Hosts 会影响所有程序的域名解析，改错可能导致网页打不开，备份文件记得保留。',
          en: 'Edits the system hosts file with backup and restore. Writing needs administrator rights; hosts changes affect name resolution for every program, and a mistake can break browsing, so keep the backup.',
      },
      'speedtest': {
          zh: '下载与上传带宽测速，使用 Cloudflare 节点，会主动联网。测速结果受同一时刻其他下载影响，测之前先关掉占带宽的程序；流量按实际网络计费。',
          en: 'Measures download and upload bandwidth against Cloudflare nodes, which means real network traffic. Other transfers skew the result, so close bandwidth-hungry programs first; the traffic counts against metered plans.',
      },
      'wifi-password': {
          zh: '列出本机已保存的 WiFi 并查看其连接密码。只能看本机连过并保存的网络，看不到别人的；导出的密码请妥善保管，不要发到公开地方。',
          en: 'Lists the WiFi networks saved on this machine and shows their passwords. It only sees networks this machine has connected to and saved; exported passwords should be kept private.',
      },
      'downloader': {
          zh: '下载直链文件，支持断点续传、自动重试与实时进度。下载中可暂停，任务在后台继续；保存位置写错时可重新选择，不会覆盖已有文件。',
          en: 'Downloads files from direct links with resume, automatic retry and live progress. You can pause and let it continue in the background; if the save path was wrong you can pick another, and existing files are not overwritten.',
      },
      'http-client': {
          zh: '发 GET / POST / PUT / DELETE 请求，自定义 Header 与请求体。调接口时用它看真实响应与状态码；它不做鉴权管理，敏感令牌不要写进会留存的请求历史。',
          en: 'Sends GET, POST, PUT and DELETE requests with custom headers and bodies. Use it to inspect real responses and status codes when debugging an API; it does not manage credentials, so avoid putting tokens into saved history.',
      },
      'static-server': {
          zh: '把一个目录临时变成 HTTP 服务，用于前端页面预览。服务只监听本机，关掉窗口即停止；它不做任何访问控制，别把敏感目录挂上去。',
          en: 'Turns a directory into a temporary HTTP server for previewing front-end pages. It listens on localhost only and stops when the window closes; there is no access control, so do not serve sensitive folders.',
      },
      'lan-scan': {
          zh: '扫描本机所在网段，列出网内设备的 IP、MAC 与主机名，可复制成表格。用来确认「这台设备到底连上没有」；部分设备会隐藏主机名或拒绝探测，显示为未知属正常。',
          en: 'Scans the local subnet and lists devices with IP, MAC and host name, copyable as a table. Good for confirming whether a device actually joined the network; some devices hide their name or refuse probes, so "unknown" is normal.',
      },
      'translate': {
          zh: '整段互译，使用 MyMemory 在线引擎，会主动联网。适合看外文资料大意；机翻结果不要直接当正式文本用，专业术语尤其要核对。',
          en: 'Translates whole passages with the MyMemory online engine, which requires network access. Good for getting the gist of foreign text; do not treat machine output as final, especially for technical terms.',
      },
      /* ---- 开发 ---- */
      'tool-chain': {
          zh: '把多个文件操作串成流水线，一键批量跑完并出报告。每一步的输出是下一步的输入，中途失败会停在该步并保留已完成的部分，方便从断点重跑。',
          en: 'Chains several file operations into a pipeline that runs in one click and produces a report. Each step feeds the next; on failure it stops at that step and keeps what already finished, so you can resume from there.',
      },
      'env-manager': {
          zh: '一键下载便携版 Python / Java / Node / C++ 工具链，并加入当前用户环境变量（可撤销）。下载需要联网，体积较大；撤销只移除本工具写入的条目，不会动你原有的配置。',
          en: 'Downloads portable Python, Java, Node and C++ toolchains and adds them to the current user\'s PATH, reversibly. Downloads need network access and can be large; undo removes only what this tool added and leaves your existing setup alone.',
      },
      'markdown-preview': {
          zh: 'Markdown 实时渲染预览，可导出 HTML。左边写右边看，适合快速检查排版；导出的是静态 HTML，样式已内联，发给别人直接能打开。',
          en: 'Live Markdown preview with HTML export. Write on the left and check the layout on the right; the exported HTML is static with inlined styles, so it opens anywhere.',
      },
      'local-notes': {
          zh: 'Markdown 笔记本：多笔记管理、实时预览、全文搜索，数据存成本地 .md 文件。文件在你自己选的目录里，可以用别的编辑器打开；删除笔记就是删文件，注意备份。',
          en: 'A Markdown notebook with multiple notes, live preview and full-text search, stored as local .md files. The files live in a folder you choose and open in other editors; deleting a note deletes the file, so keep backups.',
      },
      'command-collection': {
          zh: '保存常用 CMD / PowerShell 命令，一键执行并查看输出。执行的是真实命令，威力与在终端里敲一样；收藏的删除类命令请加确认后再用。',
          en: 'Stores frequently used CMD and PowerShell commands, runs them with one click and shows the output. They are real commands with the same power as typing in a terminal; be careful with destructive ones you saved.',
      },
      'quick-launch': {
          zh: '自定义添加软件、文件夹与网址，一键打开。条目只保存路径，不保存密码；目标被移动或卸载后条目会失效，重新指向即可。',
          en: 'Adds apps, folders and URLs to a launch bar for one-click opening. Entries store paths only, never passwords; if a target moves or is uninstalled the entry breaks, and you simply point it at the new location.',
      },
      'random-gen': {
          zh: '生成 UUID、随机数字、随机字符串与手机号等测试数据。生成的手机号只用于测试表单，不要当成真实号码使用；随机字符串可用于临时密码但仍需自行保管。',
          en: 'Generates UUIDs, random numbers, random strings and test data such as phone numbers. Generated phone numbers are for form testing only; random strings can serve as temporary passwords but still need safe handling.',
      },
      'color-convert': {
          zh: 'HEX / RGB / HSL / HSV 互转并带色块预览，配合屏幕取色器使用。转换是数学等价关系，但四舍五入会让来回转换出现 1 级以内的偏差。',
          en: 'Converts between HEX, RGB, HSL and HSV with a swatch preview, pairing with the screen colour picker. The conversions are mathematically equivalent, but rounding can cause off-by-one drift on round trips.',
      },
      'color-picker': {
          zh: '截取屏幕后放大取色，支持复制 HEX 与 RGB。取色读的是屏幕当前像素，所以要先让目标画面显示出来；多显示器下取的是鼠标所在那块屏。',
          en: 'Captures the screen, magnifies it and picks a colour, with HEX and RGB copy. It reads the pixel currently on screen, so bring the target on screen first; on multi-monitor setups it picks from the screen under the cursor.',
      },
      'coords-picker': {
          zh: '实时显示鼠标所在的屏幕坐标，同时给出 DIP 与物理像素。写界面或做自动化脚本时用它取准位置；两套数值在缩放比例不是 100% 时会不同。',
          en: 'Shows the cursor\'s screen coordinates live in both DIP and physical pixels. Use it to get exact positions for UI work or automation scripts; the two differ whenever the display scale is not 100%.',
      },
      'screen-ruler': {
          zh: '像素级透明悬浮标尺，可横竖切换并实时读数。量界面间距、截图尺寸很方便；标尺是独立悬浮窗，不影响下面的程序操作。',
          en: 'A pixel-accurate transparent overlay ruler, switchable between horizontal and vertical with live readouts. Handy for measuring UI spacing and screenshot sizes; it floats on its own and does not block the app beneath.',
      },
      /* ---- 媒体 ---- */
      'audio-cut': {
          zh: '截取音频片段、淡入淡出与音量增益，基于 ffmpeg。需要先在「FFmpeg 环境」里装好引擎；导出为常见音频格式，原始文件不会被改动。',
          en: 'Cuts audio segments and applies fades and gain, powered by ffmpeg. Install the engine first via the FFmpeg setup tool; output goes to common audio formats and the original file is never modified.',
      },
      'av-convert': {
          zh: '批量转换音视频格式、压缩、提取音频、转 GIF，参数可调。转换会重新编码，画质损失取决于码率设置；批量任务可取消，已完成的文件保留。',
          en: 'Batch-converts audio and video, compresses, extracts audio and makes GIFs with adjustable parameters. Conversion re-encodes, so quality depends on the bitrate you choose; batch jobs can be cancelled and finished files are kept.',
      },
      'av-info': {
          zh: '查看音视频的编码、分辨率、码率、时长与声道等参数。排查「为什么播放卡」或「为什么上传失败」时先看这里；它只读文件头，不解码全片。',
          en: 'Shows codec, resolution, bitrate, duration and channel layout of media files. Start here when playback stutters or an upload fails; it reads headers only and does not decode the whole file.',
      },
      'batch-ocr': {
          zh: '把整个文件夹的图片逐张识别文字，汇总导出为文本，使用本地引擎。首次使用需要下载语言包；识别准确率受图片清晰度影响，表格与手写体要人工复核。',
          en: 'Recognises text in every image of a folder and exports the combined result, using a local engine. The language pack downloads on first use; accuracy depends on image quality, and tables or handwriting need a human check.',
      },
      'exif-view': {
          zh: '查看 JPEG 的拍摄时间、设备与 GPS 等参数，并可一键清除。发照片到公开平台前先清 EXIF，否则位置信息会一起发出去；清除不可撤销。',
          en: 'Shows JPEG shooting time, device and GPS data and can strip them in one click. Clear EXIF before posting photos publicly, or the location goes with them; clearing cannot be undone.',
      },
      'ffmpeg-setup': {
          zh: '一键下载或导入 ffmpeg 与 ffprobe，为音视频功能提供引擎。音视频类工具都依赖它，没装时那些工具会明确提示；下载需要联网，也可从本机已有目录导入。',
          en: 'Downloads or imports ffmpeg and ffprobe, the engine behind the audio and video tools. Those tools clearly say when it is missing; downloading needs network access, or you can import an existing local copy.',
      },
      'img-batch': {
          zh: '批量缩放、旋转与格式转换（JPG / PNG / WebP）。批量处理会覆盖或另存，取决于你选的输出目录；先拿几张试跑确认尺寸与格式符合预期。',
          en: 'Batch-resizes, rotates and converts images between JPG, PNG and WebP. Whether files are overwritten or written elsewhere depends on the output folder you pick; run a few samples first to confirm size and format.',
      },
      'img-compress': {
          zh: '智能压缩、指定质量或压到目标体积，输出 JPG / WebP / PNG 并显示前后大小对比。压缩是有损的，压完再放大只会更糊；对比数字用来看清省了多少。',
          en: 'Compresses images smartly, at a chosen quality or to a target size, outputting JPG, WebP or PNG with before/after sizes. Compression is lossy, so do not upscale afterwards; the comparison shows how much was saved.',
      },
      'img-dedup': {
          zh: '用感知哈希找出内容相近的图片，改过尺寸或压缩过的也能找出来。它比的是「看起来像」，所以构图相似但内容不同的图也可能被判为相似，删除前逐张确认。',
          en: 'Finds visually similar images with perceptual hashing, catching resized or recompressed copies. It compares appearance, so different photos with similar composition can match too: confirm each one before deleting.',
      },
      'img-scramble': {
          zh: '用密钥把图片像素打乱或还原，防止随手查看。注意这是视觉混淆，不是加密：拿到文件的人只要有密钥或愿意写脚本就能还原，别用它保护真正敏感的图片。',
          en: 'Scrambles or restores image pixels with a key to prevent casual viewing. This is visual obfuscation, not encryption: anyone with the key or a small script can restore it, so do not use it for genuinely sensitive images.',
      },
      'img-stitch': {
          zh: '把多张截图按纵向或横向拼成一张长图。拼接按图片原始尺寸对齐，截图之间留白或尺寸不一致时会出现错位，先统一截图宽度效果最好。',
          en: 'Stitches several screenshots into one long image, vertically or horizontally. It aligns by original pixel size, so gaps or differing widths show up as offsets; matching widths beforehand gives the cleanest result.',
      },
      'img-watermark': {
          zh: '批量添加文字水印，可调位置、透明度与字号。水印是直接画进像素的，想去掉只能重新处理原图，所以先在副本上试。',
          en: 'Adds text watermarks in batch with adjustable position, opacity and size. The watermark is baked into the pixels, and removing it means reprocessing the original, so try it on a copy first.',
      },
      'screen-rec': {
          zh: '录制全屏或框选区域为 MP4，可选麦克风与摄像头画中画，支持暂停恢复与直出 GIF。录制需要屏幕录制权限，录音时注意周围环境；长时间录制文件较大。',
          en: 'Records the full screen or a region to MP4, with optional microphone and webcam picture-in-picture, pause/resume and direct GIF output. Recording needs screen capture permission; mind the surroundings when the mic is on, and long recordings get large.',
      },
      'screenshot-ocr': {
          zh: '粘贴截图或选择图片，本地识别中英文文字，首次需下载语言包。适合把图片里的文字抄成可编辑文本；识别结果可能有错字，重要内容要对照原图核对。',
          en: 'Recognises Chinese and English text from a pasted screenshot or chosen image locally; the language pack downloads on first use. Great for turning image text into editable text, but expect a few errors and verify important content against the original.',
      },
      'snip-tool': {
          zh: '框选区域截图，用箭头、矩形、文字与马赛克标注，一键复制、保存、贴图或 OCR。贴图会一直浮在屏幕上，适合对照抄写；马赛克要盖住完整区域，边缘留白会泄露内容。',
          en: 'Captures a region and annotates it with arrows, rectangles, text and mosaic, then copies, saves, pins or runs OCR. A pinned screenshot floats on screen for reference; cover the whole area with mosaic, since gaps leak content.',
      },
      'video-frames': {
          zh: '从视频抽取单帧图片，或按间隔批量导出帧序列，基于 ffmpeg。做封面、表情包或逐帧检查时用它；导出序列张数多时注意磁盘空间。',
          en: 'Extracts a single frame or a sequence at a fixed interval from a video, powered by ffmpeg. Use it for thumbnails, memes or frame-by-frame inspection; long sequences can fill the disk.',
      },
      'video-press': {
          zh: 'H.264 / H.265 重编码瘦身，可选预设、CRF、分辨率与音频码率，压完显示省了多少。压缩必然有画质损失，CRF 数值越小画质越好、文件越大。',
          en: 'Re-encodes video to H.264 or H.265 to shrink it, with presets, CRF, resolution and audio bitrate, and reports how much was saved. Compression always costs quality: a lower CRF means better quality and a bigger file.',
      },
      'video-trim': {
          zh: '按时间截取视频片段，带预览播放器，可精确到帧，基于 ffmpeg。裁剪不改动原文件，输出为新文件；预览用于确认起止点，避免剪掉关键内容。',
          en: 'Cuts a video by time with a preview player and frame accuracy, powered by ffmpeg. The original is untouched and a new file is written; use the preview to confirm the in and out points.',
      },
      'target-size': {
          zh: '把图片或音视频压到指定大小，自动多轮逼近目标体积。逼近需要多次重编码，耗时较长；目标定得过低会明显变糊或变静音，建议先试中间值。',
          en: 'Compresses images or media down to a target size by iterating automatically. Getting there takes several re-encodes and therefore time; a target that is too low turns visibly blurry or silent, so start in the middle.',
      },
      /* ---- 办公与文档 ---- */
      'pdf-tools': {
          zh: 'PDF 合并、拆分、提取页面与旋转页面，全部本地处理（pdf-lib）。不上传文件，适合处理合同与证件；处理后的文件另存，不改动原文件。',
          en: 'Merges, splits, extracts and rotates PDF pages locally with pdf-lib. Nothing is uploaded, which suits contracts and IDs; results are written as new files and originals stay intact.',
      },
      'img2pdf': {
          zh: '把多张图片合并成一个 PDF 文档。图片顺序即页面顺序，添加后可调整；页面尺寸按图片原始像素计算，超大图会生成很大的 PDF。',
          en: 'Combines several images into one PDF. Image order becomes page order and can be adjusted after adding; page size follows the image pixels, so very large images produce a very large PDF.',
      },
      'pdf2img': {
          zh: '把 PDF 页面渲染成 PNG 图片，用 pdf.js 本地渲染。可选分辨率，页数多时耗时较长且占磁盘；扫描件与矢量页渲染效果一致。',
          en: 'Renders PDF pages to PNG images locally with pdf.js. Resolution is adjustable; many pages take time and disk space, and scanned and vector pages render alike.',
      },
      'doc-preview': {
          zh: '直接预览 PDF、TXT 与 Markdown；Office 文档经 LibreOffice 转成 PDF 后预览。预览只读，不能编辑；没装 LibreOffice 时 Office 文档会提示不可用。',
          en: 'Previews PDF, TXT and Markdown directly, and Office documents after LibreOffice converts them to PDF. Preview is read-only; without LibreOffice installed, Office files report as unavailable.',
      },
      'pdf-office-convert': {
          zh: 'Office 文档与 PDF 互转，优先用 LibreOffice，未安装则用 Microsoft Office。转换质量取决于本机装的套件；批量转换可取消，中途失败的文件会单独列出。',
          en: 'Converts between Office documents and PDF, preferring LibreOffice and falling back to Microsoft Office. Quality depends on the suite installed; batch jobs can be cancelled and failed files are listed separately.',
      },
      'pdf-pages': {
          zh: '删除、重排、旋转与提取 PDF 页面，或把多份 PDF 按页合并，本地处理。适合整理扫描件；重排后页面编号会变化，交付前再核对一遍。',
          en: 'Deletes, reorders, rotates and extracts PDF pages, or merges several PDFs page by page, all locally. Good for tidying scans; reordering changes page numbers, so double-check before delivering.',
      },
      'pdf-watermark': {
          zh: '给 PDF 加文字水印与页码，本地处理不上传。水印会写进每一页，无法无损去掉；对外发之前确认水印内容与位置。',
          en: 'Adds text watermarks and page numbers to a PDF locally with no upload. The watermark is written into every page and cannot be removed losslessly, so confirm content and placement before sending.',
      },
      'pdf-extract-text': {
          zh: '从 PDF 提取纯文本，并判断是否为扫描件。扫描件没有文字层，需要改用 OCR 工具；提取顺序按页面，表格类版面可能错位，需要人工整理。',
          en: 'Extracts plain text from a PDF and reports whether it is a scan. Scanned pages have no text layer, so use the OCR tool instead; extraction follows page order, and table layouts may come out misaligned.',
      },
      'pdf-slim': {
          zh: '压缩 PDF 体积：删除元数据、清理冗余对象、启用对象流压缩。对图片型 PDF 效果有限（图片本身没被重编码）；处理前后体积对比一目了然。',
          en: 'Shrinks PDFs by dropping metadata, removing redundant objects and enabling object streams. Image-heavy PDFs gain little because the images are not recompressed; before/after sizes are shown side by side.',
      },
      'qr-generate': {
          zh: '把文本、链接或名片生成二维码，可保存 PNG。二维码内容越长格子越密，容错率越高也越密；打印或远距离扫描前先实际扫一次。',
          en: 'Generates a QR code from text, a link or a contact card, savable as PNG. Longer content and higher error correction both make the code denser, so scan it once before printing or using it at a distance.',
      },
      'qr-scan': {
          zh: '从本地图片或粘贴的截图里识别二维码内容。识别完全本地；图片太糊或二维码被遮挡会提示未识别，可换一张更清晰的图再试。',
          en: 'Decodes QR codes from a local image or a pasted screenshot. Recognition happens entirely locally; blurry or partly covered codes report "not found", so try a clearer image.',
      },
      /* ---- 安全与密码 ---- */
      'password-gen': {
          zh: '按自定义长度与字符集生成高强度随机密码。生成结果只显示在界面上，关闭即消失，需要自己保存到密码管理器；不要把密码留在聊天或截图里。',
          en: 'Generates strong random passwords with a chosen length and character set. The result is shown on screen only and disappears when closed, so save it in a password manager; never leave passwords in chats or screenshots.',
      },
      'password-strength': {
          zh: '按熵值估算评估密码强度并给出优化建议。它是本地估算，不会联网核对是否已泄露；评估通过不代表绝对安全，长度仍是最重要的因素。',
          en: 'Estimates password strength from entropy and suggests improvements. The estimate is local and does not check breach databases; passing does not make a password safe, and length still matters most.',
      },
      'clipboard-history': {
          zh: '自动记录文本与图片剪贴板历史，可检索并一键复用。历史里可能包含密码或验证码，用完记得删掉相关条目；条数上限可在设置里调。',
          en: 'Records text and image clipboard history for search and one-click reuse. The history can contain passwords or verification codes, so delete those entries after use; the retention limit is configurable in Settings.',
      },
      /* ---- 生活 ---- */
      'pomodoro': {
          zh: '专注计时、正计时与倒计时，结束后自动提醒。计时在后台继续，切到别的工具页不会停；提醒方式取决于系统通知设置。',
          en: 'Focus timer, stopwatch and countdown with an automatic reminder when time is up. Timing continues in the background when you switch tools; how the reminder appears depends on system notification settings.',
      },
      'calendar-lunar': {
          zh: '公历与农历互转，提供月历视图与节日、节气查询。适合查传统节日与生辰；节气按年份计算，不同年份的日期会有前后一天的差别。',
          en: 'Converts between the Gregorian and lunar calendars with a month view, festivals and solar terms. Handy for traditional holidays and birthdays; solar terms are computed per year and can shift by a day.',
      },
      'festival': {
          zh: '回答「今天是什么日子」：公历与农历日期、今天的节日（含清明这类节气）、未来 30 天会遇到的节日，以及你自己添加的纪念日倒数。纪念日按「每年这一天」重复，不用写年份；2 月 29 日在平年按 3 月 1 日算。首页顶部那条横幅读的是同一份数据，可以在本页关掉。',
          en: 'Answers "what day is it": the Gregorian and lunar date, today\'s festival (including solar terms such as Qingming), what is coming up in the next 30 days, and countdowns to anniversaries you add. Anniversaries repeat every year, so no year is needed; 29 February falls on 1 March in common years. The banner on the home page reads the same data and can be turned off here.',
      },
      'app-library': {
          zh: '把常用软件集中列在一处：装没装、体积多大、能一键装还是只能去官网下载。安装走 winget，与设置里的「依赖安装」是同一套流程与同一套失败提示。检测只查已知安装路径与注册表，装在自定义目录里的软件可能显示为未安装 —— 这不代表它不能正常工作。',
          en: 'Lists everyday apps in one place: whether they are installed, how big they are, and whether they can be installed in one click or only downloaded from the vendor. Installation uses winget, sharing the same flow and failure messages as Settings → Dependencies. Detection only checks known install paths and the registry, so apps installed in custom folders may show as missing — that does not mean they are unusable.',
      },
      'feedback': {
          zh: '把版本、系统、引擎（FFmpeg / Office）、软件库安装情况与崩溃日志摘要拼成一段纯文本，配上你写的描述，一键复制或另存为 .txt。这段文字不含用户名与主机名，路径里的账户名会替换成 %USER%。报问题时先写清「点了什么、期待什么、实际怎样」，再附上这段诊断，定位会快很多。',
          en: 'Bundles the version, system, engines (FFmpeg / Office), app-library install state and a crash-log summary into one plain-text report, together with your description — copy it or save it as a .txt. The text contains no user or host name, and account names in paths become %USER%. Describe what you clicked, what you expected and what happened, then attach the report; that makes diagnosis much faster.',
      },
      'notes': {
          zh: '桌面便签与待办清单，数据保存在本地。便签内容不会自动同步到别的设备；删除便签前确认不再需要，工具不提供回收站。',
          en: 'Sticky notes and a to-do list stored locally. Notes are not synced to other devices, and deletion is immediate with no recycle bin, so confirm before deleting.',
      },
      'tts': {
          zh: '用 Windows 本地语音朗读文本，可选音色、语速与音量，并可导出 WAV。朗读用系统自带的语音引擎，可选音色取决于系统装了哪些语音包。',
          en: 'Reads text aloud with Windows local voices, with selectable voice, rate and volume, and WAV export. It uses the system speech engine, so the available voices depend on installed language packs.',
      },
  };
  function has(id) { return !!HELP[id]; }
  function get(id, lang) {
      const h = HELP[id];
      if (!h)
          return '';
      return lang === 'en' ? (h.en || h.zh) : (h.zh || h.en);
  }
  function ids() { return Object.keys(HELP); }
  function count() { return Object.keys(HELP).length; }
  exports._HELP = HELP;
  const windowToolHelp = { has, get, ids, count, _HELP: exports._HELP };
  if (typeof window !== 'undefined')
      Object.assign(window, { ToolHelp: windowToolHelp });

  return exports;
});
