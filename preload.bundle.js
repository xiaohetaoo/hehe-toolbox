/* 自动生成：node scripts/build-renderer.js；源文件 preload.js，勿手改 */
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// lib/channels.js
var require_channels = __commonJS({
  "lib/channels.js"(exports2, module2) {
    "use strict";
    var CHANNELS2 = {
      /* ---- 目录搬家（dir-* 通道）----
       * 名字与 lib/dir-move.js 的状态机对齐：precheck 只校验、move 真正执行。
       * 拆成两个通道而不是一个，是因为预检必须能在**不产生任何副作用**的前提下
       * 反复调用（用户改一下目标路径就会重查），而执行是一次性的。 */
      DIR_MOVE: {
        PRECHECK: "dir:move-precheck",
        MOVE: "dir:move"
      },
      /* ---- 权限与链接（acl / link / file 域）----
       * 这几组语义互相咬合：链接体检（link:scan）会调权限诊断（acl:diagnose）
       * 的同一套判据，所以放在同一组里常量化，改一处两边同步。 */
      ACL_LINKS: {
        ACL_DIAGNOSE: "acl:diagnose",
        ACL_REPAIR: "acl:repair",
        LINK_SCAN: "link:scan",
        LINK_REMOVE: "link:remove",
        /* 文件被哪个进程占用：单文件版与目录版。
         * 两个通道而不是一个，是因为 Restart Manager 的批量语义与单文件查询
         * 返回结构不同（见 lib/rm-lockers.js 顶部说明）。 */
        WHO_LOCKS: "file:who-locks",
        WHO_LOCKS_DIR: "file:who-locks-dir",
        /* 真正的「解锁」：结束占用文件的进程，然后重试原操作。
         *
         * 【为什么单开一条通道，而不是让渲染层连调 PROC.KILL + FS.DELETE】
         * 三步之间必须原子：① 复核占用已解除 ② 结束进程 ③ 重试删除。
         * 分开调的话，中间任何一步失败，界面都会停在一个说不清的状态
         * （进程杀了但文件还是删不掉 / 文件没了但提示失败）。
         * 而且「哪些进程允许结束」这条安全判据只能有一份 ——
         * 放渲染层就等于把它交给了可以被页面脚本影响的代码。 */
        UNLOCK: "file:unlock"
      },
      /* ============================================================
       * v0.4.2：下面 39 组从字面量迁入，至此 168 个通道全部常量化。
       *
       * 此前这里是一段「TODO：下一轮逐域迁移」的说明加一张分布表。
       * 那套做法的前提是「一次只迁一个域」——因为迁移会连带打破二十多个
       * 测试里的 `src.indexOf("handle('通道名'")` 定位，那个耦合面比迁移
       * 本身更难处理。现在定位这件事已经收进 scripts/lib/seg-from-handler.js
       * （按通道名反查常量路径，两种写法都认），于是可以一次迁完，
       * 不必再维护一张会过期的进度表。
       * ============================================================ */
      /* ---- 应用级：窗口信息、主题/强调色/语言/热键、自启、崩溃日志入口 ---- */
      APP: {
        CRASH_CLEAR: "app:crash-clear",
        CRASH_INFO: "app:crash-info",
        CRASH_READ: "app:crash-read",
        CRASH_REVEAL: "app:crash-reveal",
        GET_AUTOSTART: "app:get-autostart",
        GET_INFO: "app:get-info",
        /* 启动阶段耗时（bootMark 收集的内存记录），设置页「启动性能」用。 */
        STARTUP_REPORT: "app:startup-report",
        /* 环境体检：PATH 条目与是否存在（只在设置页打开时调用）。 */
        ENV_HEALTH: "app:env-health",
        /* 设置 → 数据与隐私 → 恢复出厂设置。只接受明确确认，具体清理边界
         * 见 lib/factory-reset.js：先备份用户数据，再重置，绝不先删后报错。 */
        FACTORY_RESET: "app:factory-reset",
        /* 设置 → 关于 → 更新历史：不带参数回版本列表，带版本号回该版正文。 */
        UPDATE_HISTORY: "app:update-history",
        /* 把当前工具页「弹」成独立窗口（v0.6.0，标签拖出手势的后端）。 */
        OPEN_TOOL_WINDOW: "app:open-tool-window",
        SET_ACCENT: "app:set-accent",
        SET_AUTOSTART: "app:set-autostart",
        SET_HOTKEY: "app:set-hotkey",
        SET_LANG: "app:set-lang",
        SET_THEME: "app:set-theme",
        /* 设置页保存托盘快捷项后通知主进程重建菜单。 */
        SET_TRAY_ACTIONS: "app:set-tray-actions",
        /* 「全局界面偏好变了」的推送（v0.6.4）。语言 / 配色 / 深浅这三项是
         * **整个应用**的偏好，但状态所有权一直在渲染层：i18n.setLang 只作用
         * 当前窗口，data-accent / data-theme 写的是当前 document 的
         * documentElement。主进程只被动收到渲染层的 SET_*，从来没有反向通道，
         * 于是已打开的独立工具窗口会一直停在旧语言、旧主色、旧明暗。
         * 这条通道就是那个反向通道：SET_LANG / SET_ACCENT / SET_THEME 三个
         * handler 写完之后各广播一次，每个窗口自己按收到的值应用。 */
        UI_PREFS_CHANGED: "app:ui-prefs-changed",
        /* 「hehe-data.json 写盘失败」的推送。
         * store:set 是「先改内存、200ms 后落盘」，落盘时磁盘满/文件被占用
         * 只在主进程 console 里留一行，渲染层早已收到 success —— 用户设的
         * 东西看起来保存了，重启后全部回默认值。这条推送让界面能说一次原因。 */
        STORE_FAIL: "app:store-fail"
      },
      /* ---- 开机自启项（注册表 Run 键） ---- */
      AUTOSTART: {
        DELETE: "autostart:delete",
        DISABLED_LIST: "autostart:disabled-list",
        ENABLE: "autostart:enable",
        /* 只读汇总：注册表 Run + 启动文件夹 + 计划任务 + 自启服务 */
        INVENTORY: "autostart:inventory",
        LIST: "autostart:list"
      },
      /* ---- 剪贴板读写（文本与图片） ---- */
      CLIP: {
        READ_IMAGE: "clip:read-image",
        READ_TEXT: "clip:read-text",
        READ_THUMB: "clip:read-thumb",
        REMOVE_IMAGES: "clip:remove-images",
        SAVE_IMAGE: "clip:save-image",
        WRITE_IMAGE: "clip:write-image",
        WRITE_TEXT: "clip:write-text"
      },
      /* ---- 文件内容全文搜索 ---- */
      CONTENT: {
        SEARCH: "content:search"
      },
      /* ---- 右键菜单（本项目自定义项 与 Win11 经典菜单） ---- */
      CTXMENU: {
        CLASSIC: "ctxmenu:classic",
        CLASSIC_STATUS: "ctxmenu:classic-status",
        LIST: "ctxmenu:list",
        TOGGLE: "ctxmenu:toggle"
      },
      /* ---- 高危功能门禁：开关状态与逐工具能力 ---- */
      DANGEROUS: {
        LIST: "dangerous:list",
        SET: "dangerous:set",
        TOOL_CAPS: "dangerous:tool-caps"
      },
      /* ---- 开发环境（便携运行时下载与管理） ---- */
      ENV: {
        APPLY: "env:apply",
        CATALOG: "env:catalog",
        CLEAN: "env:clean",
        DETECT: "env:detect",
        INSTALL: "env:install",
        OPEN_TERMINAL: "env:open-terminal",
        REMOVE: "env:remove",
        UNAPPLY: "env:unapply"
      },
      /* ---- 系统打开/保存对话框 ---- */
      DIALOG: {
        OPEN: "dialog:open",
        SAVE: "dialog:save"
      },
      /* ---- 命令执行（受 CAP_GATED_CHANNELS 门禁保护） ---- */
      EXEC: {
        RUN: "exec:run",
        STREAM: "exec:stream"
      },
      /* ---- FFmpeg 环境与音视频处理 ---- */
      FFMPEG: {
        AUDIO_CUT: "ffmpeg:audio-cut",
        CONVERT: "ffmpeg:convert",
        DOWNLOAD: "ffmpeg:download",
        FRAMES: "ffmpeg:frames",
        /* 硬件编码能力探测（v0.6.8）。首次调用真跑三个编码器，约 1 秒，
         * 主进程内有缓存；设置页与转码页都靠它显示"当前用的是哪个编码器"。 */
        HW_PROBE: "ffmpeg:hw-probe",
        PICK: "ffmpeg:pick",
        PRESS: "ffmpeg:press",
        PROBE: "ffmpeg:probe",
        REMOVE: "ffmpeg:remove",
        STATUS: "ffmpeg:status",
        /* 视频裁剪（v0.5.0）。键名按字母序插在 STATUS 之后 ——
         * 这个表整体是按字母排的，新条目随手加到末尾会让 diff 变噪。 */
        TRIM: "ffmpeg:trim"
      },
      /* ---- 文件系统（最大的一个域：读写/哈希/加密/分割/重命名/清理） ---- */
      FS: {
        CLEAN_JUNK: "fs:clean-junk",
        DECRYPT_FILE: "fs:decrypt-file",
        DEDUPE: "fs:dedupe",
        DELETE: "fs:delete",
        DELETE_EMPTY: "fs:delete-empty",
        /* 逐层列出某个目录的直接子项及体积（空间分析器的下钻） */
        DIR_CHILDREN: "fs:dir-children",
        ENCRYPT_FILE: "fs:encrypt-file",
        EXISTS: "fs:exists",
        HASH_FILE_MULTI: "fs:hash-file-multi",
        HASH_TEXT_MULTI: "fs:hash-text-multi",
        LIST: "fs:list",
        MERGE_PARTS: "fs:merge-parts",
        MKDIR: "fs:mkdir",
        OPEN_PATH: "fs:open-path",
        /* 【只动本应用自己产出的东西，不走高危门禁】
         * 渲染层清理「自己刚写出来的文件」（压缩结果比原图大 → 删掉、候选没达标
         * → 删掉/改名、Office 预览临时目录、截图 OCR 临时 PNG）原来走
         * fs:delete / fs:rename，而那两个通道被「文件删除」门禁管着（默认关闭），
         * 于是默认配置下这些清理全部静默失败、用户目录里堆满垃圾。
         * 这两个通道的判据是 lib/own-files.js：路径必须是本应用本次进程写出来的，
         * 或者是白名单里的临时产物名且落在临时根下 —— 两条都不满足就拒绝。
         * 所以它们不需要高危开关，也不会变成任意删除入口。 */
        OWN_DELETE: "fs:own-delete",
        OWN_RENAME: "fs:own-rename",
        READ_FILE_B64: "fs:read-file-b64",
        /* 按字节区间读文件（PDF 分片预览用）：不整读大文件，单次长度在主进程有上限。 */
        READ_RANGE: "fs:read-range",
        READ_TEXT: "fs:read-text",
        RENAME: "fs:rename",
        /* 多文件同目录重命名事务：全有或全无；传 null 触发上次未完成事务的恢复。 */
        TX_RENAME: "fs:tx-rename",
        /* 递归复制一个目录到另一个位置（定时备份用）。
         * 【为什么要独立通道而不是让渲染层逐个文件调 WRITE_FILE_B64】
         * 备份一个几万文件的目录，逐个走 IPC 既慢又容易在中途失败后留下半套；
         * 主进程做可以流式拷贝、按体积报进度、支持取消，并且能在同一个 try 里
         * 保证"失败就整体回滚"，不会让用户拿到一份缺文件的备份。 */
        COPY_TREE: "fs:copy-tree",
        SCAN_EMPTY_DIRS: "fs:scan-empty-dirs",
        SCAN_JUNK: "fs:scan-junk",
        SCAN_TREE: "fs:scan-tree",
        SHOW_ITEM: "fs:show-item",
        SPLIT_FILE: "fs:split-file",
        STAT: "fs:stat",
        STAT_MULTI: "fs:stat-multi",
        UNIQUE_PATH: "fs:unique-path",
        WRITE_FILE_B64: "fs:write-file-b64",
        WRITE_TEXT: "fs:write-text"
      },
      /* ---- hosts 文件读写与备份还原 ---- */
      HOSTS: {
        BACKUP: "hosts:backup",
        BACKUPS: "hosts:backups",
        READ: "hosts:read",
        RESTORE: "hosts:restore",
        WRITE: "hosts:write"
      },
      /* ---- 后台任务控制 ---- */
      JOB: {
        KILL: "job:kill",
        /* 查询当前运行中的任务（任务指示器用）。只读，不改任何状态。 */
        LIST: "job:list"
      },
      /* ---- 局域网扫描 ---- */
      LAN: {
        SCAN: "lan:scan"
      },
      /* ---- 农历与公历互转 ---- */
      LUNAR: {
        L2S: "lunar:l2s",
        S2L: "lunar:s2l",
        /* 整月一次取（日历页专用）。原来要逐日 await 31 次串行 IPC，
         * 用户点一次「›」翻月就是 31 次往返，连续翻几个月明显卡顿。
         * 农历换算是纯计算，批量不会增加主进程负担。 */
        MONTH: "lunar:month"
      },
      /* ---- 网络诊断（接口/公网 IP/端口/测速/下载） ---- */
      NET: {
        DOWNLOAD: "net:download",
        FLUSH_DNS: "net:flush-dns",
        HTTP: "net:http",
        INTERFACES: "net:interfaces",
        PUBLIC_IP: "net:public-ip",
        SCAN: "net:scan",
        SPEEDTEST: "net:speedtest",
        TCP_TEST: "net:tcp-test"
      },
      /* ---- 便签导出 ---- */
      NOTES: {
        PDF: "notes:pdf"
      },
      /* ---- LibreOffice 文档转换 ---- */
      OFFICE: {
        CONVERT: "office:convert",
        STATUS: "office:status"
      },
      /* ---- 电源计划 ---- */
      POWER: {
        LIST: "power:list",
        SET: "power:set"
      },
      /* ---- 进程列表与结束 ---- */
      PROC: {
        DETAIL: "proc:detail",
        KILL: "proc:kill",
        LIST: "proc:list"
      },
      /* ---- 二维码生成 ---- */
      QR: {
        GENERATE: "qr:generate"
      },
      /* ---- 屏幕录制 ---- */
      REC: {
        AUDIO_DEVICES: "rec:audio-devices",
        PAUSE: "rec:pause",
        RESUME: "rec:resume",
        START: "rec:start",
        STOP: "rec:stop"
      },
      /* ---- 定时任务 ---- */
      SCHED: {
        ADD: "sched:add",
        LIST: "sched:list",
        REMOVE: "sched:remove",
        /* 一次性定时（睡眠 / 锁屏）。
         * 【为什么要有专门的通道】
         * 这两件事原来完全靠渲染层的 setInterval 计时，而 App.onCleanup 会在
         * 切页时把它清掉 —— 用户设了「30 分钟后睡眠」，去别的工具页待一会儿
         * 回来，倒计时没了、睡眠也不会发生，而界面那行「将在 30 分钟后睡眠」
         * 的承诺已经落空。关机/重启走的是系统 shutdown 计划，切页不受影响 ——
         * 同一个卡片里两种行为不一致，最容易让用户不信任。
         * 放到主进程：切页、关窗都不影响，配置持久化（重启后仍生效）。 */
        ONCE_ADD: "sched:once-add",
        ONCE_LIST: "sched:once-list",
        ONCE_REMOVE: "sched:once-remove"
      },
      /* ---- 屏幕截图与取色 ---- */
      SCREEN: {
        CAPTURE: "screen:capture",
        CURSOR: "screen:cursor"
      },
      /* ---- 全局文件搜索（Everything 式） ---- */
      SEARCH: {
        BUILD: "search:build",
        ENV: "search:env",
        ES: "search:es",
        FREE: "search:free",
        INDEX_STATUS: "search:index-status",
        QUERY: "search:query",
        QUICK: "search:quick"
      },
      /* ---- 本地静态服务器 ---- */
      SERVER: {
        START: "server:start",
        STATUS: "server:status",
        STOP: "server:stop"
      },
      /* ---- 7-Zip 压缩与解压 ---- */
      SEVEN: {
        COMPRESS: "seven:compress",
        EXTRACT: "seven:extract",
        LIST: "seven:list",
        STATUS: "seven:status"
      },
      /* ---- 用系统默认程序打开 URL/路径 ---- */
      SHELL: {
        OPEN_URL: "shell:open-url"
      },
      /* ---- 超级拖拽：文件说明、打开、安装 ---- */
      SUPER: {
        /* 批量取文件说明（路径数组 → 每条的类型/大小/推荐软件/预览地址）。 */
        INFO: "super:info",
        /* 白名单软件的本机安装检测（只查已知路径，不扫盘）。 */
        DETECT: "super:detect",
        /* 打开：不带 appId 走系统默认程序；带 appId 走白名单程序。 */
        OPEN: "super:open",
        /* 没有合适软件时，调 Windows 的「打开方式」对话框。 */
        OPEN_WITH_DIALOG: "super:open-with-dialog",
        /* 用 winget 安装推荐软件；进度走 SUPER.INSTALL_PROGRESS 推送。 */
        INSTALL: "super:install",
        INSTALL_PROGRESS: "super:install-progress"
      },
      /* ---- 截图标注流程 ---- */
      SNIP: {
        FINISH: "snip:finish",
        PIN_CLIPBOARD: "snip:pin-clipboard",
        START: "snip:start"
      },
      /* ---- 启动快照：首帧前一次取回所有立即可用的状态 ----
       * 之前渲染层按 keepAlive / prefs / favorites / recents / hotkeys /
       * toolOrder / dangerous / hiddenTools 分组串行 invoke，首帧要等 9 次往返。
       * 主进程的 store 已经整份在内存里，合成一次返回即可。 */
      BOOT: {
        SNAPSHOT: "boot:snapshot"
      },
      /* ---- 应用数据存储（settings/favorites/recents 等） ---- */
      STORE: {
        GET: "store:get",
        HEALTH: "store:health",
        SET: "store:set"
      },
      /* ---- Windows 服务 ---- */
      SVC: {
        ACTION: "svc:action",
        LIST: "svc:list"
      },
      /* ---- 系统信息：硬件、监控、磁盘健康、回收站 ---- */
      SYS: {
        BATTERY_DETAIL: "sys:battery-detail",
        DISK_HEALTH: "sys:disk-health",
        HW_INFO: "sys:hw-info",
        POWER: "sys:power",
        RECYCLE_EMPTY: "sys:recycle-empty",
        /* 系统还原点：列出 / 创建 / 删除（删除走「系统还原点」高危能力）/ 启停保护 / 查看占用 */
        RESTORE_CREATE: "sys:restore-create",
        RESTORE_DELETE: "sys:restore-delete",
        RESTORE_ENABLE: "sys:restore-enable",
        RESTORE_LIST: "sys:restore-list",
        RESTORE_STORAGE: "sys:restore-storage"
      },
      /* ---- 目标体积压缩 ---- */
      TARGET: {
        COMPRESS_AV: "target:compress-av",
        EVAL_IMAGE: "target:eval-image",
        PLAN_IMAGE: "target:plan-image"
      },
      /* ---- 文本编码探测与重编码 ---- */
      TEXT: {
        CAN_REENCODE: "text:can-reencode",
        DETECT_ENCODING: "text:detect-encoding"
      },
      /* ---- 语音合成 ---- */
      TTS: {
        SPEAK: "tts:speak",
        VOICES: "tts:voices",
        WAV: "tts:wav"
      },
      /* ---- 自动更新 ---- */
      UPDATE: {
        APPLY: "update:apply",
        /* 纯推送：启动时自动检查发现新版后通知渲染层（v0.6.8）。
         * 不注册 handle —— 渲染层只订阅，没有任何"调用"语义。见下方 PUSH_ONLY。 */
        AVAILABLE: "update:available",
        CHECK: "update:check",
        CLEANUP: "update:cleanup",
        MARK_PENDING: "update:mark-pending",
        /* 自动更新（NSIS 安装版）：查询状态 / 用户确认后安装。 */
        AUTO_STATE: "update:auto-state",
        INSTALL_NOW: "update:install-now",
        /* 推送通道：主进程 send、渲染层 on。它没有 handle，
         * 所以必须登记在 PUSH_ONLY 里，否则「常量表里的通道都要有 handler」
         * 那一条会红。 */
        STATE_PUSH: "update:auto-state-push"
      },
      /* ---- WLAN 配置与密码 ---- */
      WIFI: {
        KEY: "wifi:key",
        PROFILES: "wifi:profiles"
      },
      /* ---- 主窗口与贴图/标尺辅助窗口 ---- */
      WIN: {
        CLOSE: "win:close",
        MAXIMIZE: "win:maximize",
        MINIMIZE: "win:minimize",
        PIN_CLOSE: "win:pin-close",
        PIN_MOVE: "win:pin-move",
        PIN_RESIZE: "win:pin-resize",
        RULER: "win:ruler",
        RULER_CLOSE: "win:ruler-close",
        RULER_MOVE: "win:ruler-move",
        RULER_RESIZE: "win:ruler-resize",
        /* 截取调用方窗口的内容区，供标签拖拽时做跟手预览（v0.6.3）。 */
        THUMBNAIL: "win:thumbnail"
      },
      /* ---- 窗口管理（置顶/透明度/列表） ---- */
      WINMGR: {
        BOTTOM: "winmgr:bottom",
        LIST: "winmgr:list",
        OPACITY: "winmgr:opacity",
        TOPMOST: "winmgr:topmost",
        /* 把窗口摆到指定矩形（窗口布局工具用）。
         * 与 TOPMOST/BOTTOM 分开成一条新通道，而不是给它们加参数：
         * 那两个动作只改 Z 序、语义单一；摆位置要动几何、还要先恢复
         * 最小化/最大化的窗口（Win32 的既定要求），失败原因也不同。
         * 混成一个通道会让"置顶"也要处理几何参数，徒增出错面。 */
        PLACE: "winmgr:place"
      },
      /* ---- zip 压缩与解压 ---- */
      ZIP: {
        COMPRESS: "zip:compress",
        EXTRACT: "zip:extract"
      }
    };
    function flatten(groups) {
      const out = {};
      const walk = (obj, prefix) => {
        for (const [k, v] of Object.entries(obj)) {
          if (typeof v === "string") out[prefix ? prefix + "." + k : k] = v;
          else walk(v, prefix ? prefix + "." + k : k);
        }
      };
      walk(groups || CHANNELS2, "");
      return out;
    }
    var MIGRATION = {
      /* 通道总数（含纯推送的 PUSH_ONLY 那一条）。
       *
       * 【这里曾经写着「那 4 个仍是 main.js 里的字面量，没并入 CHANNELS」】
       * 那是 v0.4.0 的事实，v0.4.2 全量迁移之后已经不成立 —— 全部进了
       * 常量表，主进程零字面量。注释没跟着改，于是它描述的是一个**相反**的
       * 状态：读到这里的人会以为还有 4 条没迁，去 main.js 里找那些字面量而找不到。
       * 这正是上面「注释会过期、所以要做成机读常量」那段话自己踩的坑 ——
       * 常量读起来是准的，旁边的解释却是错的，而人先读解释。
       * 现在 TOTAL 与 MIGRATED 相等，含义就是「一条都不剩」。
       * 新增通道时两个数字一起加：脚本 test-channels-sync 的 6f 会强制对齐。
       *
       * 【176 → 180（2026-11-09）】一次加了 4 条：
       *   LUNAR.MONTH       日历整月一次取（把 31 次串行 IPC 压成 1 次）
       *   SCHED.ONCE_ADD    一次性定时（睡眠/锁屏）持久化到主进程
       *   SCHED.ONCE_LIST   列出挂起的一次性定时
       *   SCHED.ONCE_REMOVE 撤销一条
       * 它们都真的注册了 handle（sched:once-fired 是推送，不在表里）。
       *
       * 【180 → 181（2026-11-13）】加了一条：
       *   WINMGR.PLACE      把窗口摆到指定矩形（窗口布局工具用）
       * 与 TOPMOST/BOTTOM 分开成新通道的理由：那两个只改 Z 序、语义单一；
       * 摆位置要动几何、还要先恢复最小化/最大化（Win32 的既定要求），
       * 失败原因也不同。混成一个通道会让"置顶"也要处理几何参数。
       *
       * 【202 → 204（2026-12-10）】加了两条：
       *   FS.OWN_DELETE      只删本应用自己产出的文件（判据见 lib/own-files.js）
       *   FS.OWN_RENAME      同上，只改名不越目录
       * 它们是给渲染层「清理自己刚写出来的东西」用的 —— 原来走 fs:delete /
       * fs:rename，被「文件删除」高危门禁管着，默认配置下全部静默失败。 */
      /* 【204 → 205（2026-12-11）】加了一条 APP.UPDATE_HISTORY：
       * 设置 → 关于 → 更新历史读取 docs/release-notes（只读）。 */
      /* 【205 → 211（2026-12-11）】加了一组 SUPER 通道（超级拖拽）：
       *   SUPER.INFO / DETECT / OPEN / OPEN_WITH_DIALOG / INSTALL 五条 invoke，
       *   加 SUPER.INSTALL_PROGRESS 一条纯推送。 */
      /* 【212 → 213（2026-12-12）】加了一条 BOOT.SNAPSHOT：首帧前一次取回
       * 保活上限/偏好/收藏/最近/高危能力，替代渲染层 9 次串行 store:get。 */
      /* 【213 → 214（2026-12-13）】加了一条 APP.FACTORY_RESET：
       * 设置 → 数据与隐私 → 恢复出厂设置（主进程专用，先备份再重置）。 */
      /* 【214 → 216（2026-12-15）】加了两条只读诊断通道：
       *   APP.STARTUP_REPORT  启动阶段耗时（内存打点，不写盘）
       *   APP.ENV_HEALTH      PATH 条目与目录是否存在（设置 → 依赖安装 → 环境体检）
       */
      /* 【217 → 218（2026-12-18）】加了一条 FS.READ_RANGE：大 PDF 分片读取预览。 */
      /* 【218 → 219（2026-12-19）】加了一条 NET.FLUSH_DNS：网络体检后刷新 DNS 缓存。 */
      /* 【219 → 220（2026-12-22）】加了一条 FS.TX_RENAME：批量重命名事务（传 null 恢复未完成事务）。 */
      TOTAL: 220,
      /* 已经换成常量引用的通道数 = flatten(CHANNELS) 的条目数。
       * 这里写死而不是用 Object.keys(flatten()).length 动态算，
       * 是为了让「加了常量但没在主进程用上」这种情况也能被发现：
       * 动态算的话，往表里加一条就自动算"已迁移"，而主进程可能还在用字面量。 */
      MIGRATED: 220
    };
    var EVENTS2 = Object.freeze({
      /* 后台任务（job 系列）：进度 / 流式输出 / 结束。迁移的样板域。 */
      JOB: Object.freeze({
        PROGRESS: "job:progress",
        STREAM: "job:stream",
        EXIT: "job:exit"
      }),
      SYS: Object.freeze({ STATS: "sys:stats" }),
      SNIP: Object.freeze({ OCR: "snip:ocr", REGION: "snip:region" }),
      APP: Object.freeze({
        OPEN_TOOL: "app:open-tool",
        ALREADY_RUNNING: "app:already-running",
        UI_PREFS_CHANGED: CHANNELS2.APP.UI_PREFS_CHANGED,
        STORE_FAIL: CHANNELS2.APP.STORE_FAIL
      }),
      SCHED: Object.freeze({ FIRE: "sched:fire", ONCE_FIRED: "sched:once-fired" }),
      TRAY: Object.freeze({ ERR: "tray:err" }),
      SERVER: Object.freeze({ LOG: "server:log" }),
      WIN: Object.freeze({ MAXIMIZED: "win:maximized" }),
      HOTKEY: Object.freeze({ PRESSED: "hotkey:pressed" }),
      SETTINGS: Object.freeze({ THEME_CHANGED: "settings.theme-changed" }),
      UPDATE: Object.freeze({
        AVAILABLE: CHANNELS2.UPDATE.AVAILABLE,
        AUTO_STATE_PUSH: CHANNELS2.UPDATE.STATE_PUSH
      }),
      SUPER: Object.freeze({ INSTALL_PROGRESS: CHANNELS2.SUPER.INSTALL_PROGRESS }),
      /* 辅助窗（贴图/标尺/截图）的主题色推送。 */
      AUX: Object.freeze({ ACCENT: "aux:accent" }),
      /* 启动窗阶段推送。只发给 splash.html，主窗收不到（见 preload 的 PAGE_RULES）。 */
      SPLASH: Object.freeze({ STEP: "splash:step", DONE: "splash:done" })
    });
    var PUSH_ONLY = ["APP.UI_PREFS_CHANGED", "APP.STORE_FAIL", "UPDATE.AVAILABLE", "UPDATE.STATE_PUSH", "SUPER.INSTALL_PROGRESS"];
    module2.exports = { CHANNELS: CHANNELS2, EVENTS: EVENTS2, flatten, MIGRATION, PUSH_ONLY };
  }
});

// lib/expr-eval.js
var require_expr_eval = __commonJS({
  "lib/expr-eval.js"(exports2, module2) {
    "use strict";
    var FUNCS = Object.assign(/* @__PURE__ */ Object.create(null), {
      sin: Math.sin,
      cos: Math.cos,
      tan: Math.tan,
      asin: Math.asin,
      acos: Math.acos,
      atan: Math.atan,
      log10: Math.log10,
      log: Math.log10,
      ln: Math.log,
      sqrt: Math.sqrt,
      abs: Math.abs,
      ceil: Math.ceil,
      floor: Math.floor,
      round: Math.round,
      exp: Math.exp
    });
    var CONSTS = Object.assign(/* @__PURE__ */ Object.create(null), { pi: Math.PI, e: Math.E });
    var has = (tbl, k) => Object.prototype.hasOwnProperty.call(tbl, k);
    function tokenize(src) {
      const s = String(src || "").replace(/×/g, "*").replace(/÷/g, "/").replace(/，/g, ",");
      const tokens = [];
      let i = 0;
      while (i < s.length) {
        const c = s[i];
        if (/[\s]/.test(c)) {
          i++;
          continue;
        }
        if (c === "_") {
          i++;
          continue;
        }
        if (/[0-9.]/.test(c)) {
          let j = i;
          while (j < s.length && /[0-9._]/.test(s[j])) j++;
          if (j < s.length && (s[j] === "e" || s[j] === "E")) {
            let k = j + 1;
            if (k < s.length && (s[k] === "+" || s[k] === "-")) k++;
            let d = k;
            while (d < s.length && /[0-9]/.test(s[d])) d++;
            if (d > k) j = d;
          }
          const numRaw = s.slice(i, j);
          const numStr = numRaw.replace(/_/g, "");
          if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(numStr)) {
            throw new Error("数字格式无效: " + numRaw);
          }
          tokens.push({ t: "num", v: parseFloat(numStr) });
          i = j;
          continue;
        }
        if (/[A-Za-z]/.test(c)) {
          let j = i;
          while (j < s.length && /[A-Za-z0-9]/.test(s[j])) j++;
          const raw = s.slice(i, j);
          const word = raw.toLowerCase();
          if (has(FUNCS, word)) {
            tokens.push({ t: "func", v: word });
            i = j;
            continue;
          }
          if (has(CONSTS, word)) {
            tokens.push({ t: "const", v: word });
            i = j;
            continue;
          }
          throw new Error("不支持的函数或常量: " + s.slice(i, j));
        }
        if ("+-*/%^()".includes(c)) {
          tokens.push({ t: "op", v: c });
          i++;
          continue;
        }
        throw new Error("不支持的字符: " + c);
      }
      return tokens;
    }
    function parse(tokens) {
      let pos = 0;
      const peek = () => tokens[pos];
      const next = () => tokens[pos++];
      function primary() {
        const tk = peek();
        if (!tk) throw new Error("表达式不完整");
        if (tk.t === "num") {
          next();
          return tk.v;
        }
        if (tk.t === "const") {
          next();
          return CONSTS[tk.v];
        }
        if (tk.t === "func") {
          const name = next().v;
          if (!peek() || peek().v !== "(") throw new Error("函数 " + name + " 后需要括号");
          next();
          const arg = addSub();
          if (!peek() || peek().v !== ")") throw new Error("括号不匹配");
          next();
          return FUNCS[name](arg);
        }
        if (tk.t === "op" && tk.v === "(") {
          next();
          const v = addSub();
          if (!peek() || peek().v !== ")") throw new Error("括号不匹配");
          next();
          return v;
        }
        throw new Error("表达式无效");
      }
      function unary() {
        const tk = peek();
        if (tk && tk.t === "op" && (tk.v === "-" || tk.v === "+")) {
          next();
          const v = unary();
          return tk.v === "-" ? -v : v;
        }
        return power();
      }
      function power() {
        const base = primary();
        const tk = peek();
        if (tk && tk.t === "op" && tk.v === "^") {
          next();
          const exp = unary();
          return Math.pow(base, exp);
        }
        if (tk && tk.t === "op" && tk.v === "*") {
          const save = pos;
          next();
          if (peek() && peek().t === "op" && peek().v === "*") {
            next();
            const exp = unary();
            return Math.pow(base, exp);
          }
          pos = save;
        }
        return base;
      }
      function mulDiv() {
        let v = unary();
        while (true) {
          const tk = peek();
          if (!tk || tk.t !== "op") break;
          if (tk.v === "*") {
            next();
            v = v * unary();
          } else if (tk.v === "/") {
            next();
            v = v / unary();
          } else if (tk.v === "%") {
            next();
            v = v % unary();
          } else break;
        }
        return v;
      }
      function addSub() {
        let v = mulDiv();
        while (true) {
          const tk = peek();
          if (!tk || tk.t !== "op") break;
          if (tk.v === "+") {
            next();
            v = v + mulDiv();
          } else if (tk.v === "-") {
            next();
            v = v - mulDiv();
          } else break;
        }
        return v;
      }
      const val = addSub();
      if (pos < tokens.length) throw new Error("表达式尾部有多余内容");
      return val;
    }
    function evaluate(expr) {
      const src = String(expr == null ? "" : expr).trim();
      if (!src) throw new Error("表达式为空");
      const tokens = normalizePercent(tokenize(src));
      let v;
      try {
        v = parse(tokens);
      } catch (err) {
        const isOverflow = err instanceof RangeError || /call stack/i.test(String(err && err.message || ""));
        if (!isOverflow) throw err;
        throw new Error("表达式嵌套太深，超出可计算范围（可以先算内层，再代回外层）");
      }
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("无法计算（除数为 0 或结果溢出）");
      return v;
    }
    function normalizePercent(tokens) {
      const operandAt = (i) => {
        const tk = tokens[i];
        if (!tk) return null;
        if (tk.t === "num" || tk.t === "const") return { len: 1, isPercentCandidate: false };
        if (tk.t === "func") {
          let depth = 0;
          for (let k = i + 1; k < tokens.length; k++) {
            const t = tokens[k];
            if (t.t === "op" && t.v === "(") depth++;
            else if (t.t === "op" && t.v === ")") {
              depth--;
              if (depth === 0) return { len: k - i + 1, isPercentCandidate: false };
            }
          }
          return null;
        }
        if (tk.t === "op" && tk.v === "(") {
          let depth = 0;
          for (let k = i; k < tokens.length; k++) {
            const t = tokens[k];
            if (t.t === "op" && t.v === "(") depth++;
            else if (t.t === "op" && t.v === ")") {
              depth--;
              if (depth === 0) return { len: k - i + 1, isPercentCandidate: false };
            }
          }
          return null;
        }
        if (tk.t === "op" && (tk.v === "-" || tk.v === "+")) {
          const inner = operandAt(i + 1);
          if (!inner) return null;
          return { len: 1 + inner.len, isPercentCandidate: false };
        }
        return null;
      };
      const isPercentAt = (i) => {
        const tk = tokens[i];
        if (!tk || tk.t !== "op" || tk.v !== "%") return false;
        if (tokens[i - 1] && tokens[i - 1].t === "op" && tokens[i - 1].v === "%") return false;
        const prev = tokens[i - 1];
        if (!prev) return false;
        const prevIsOperandEnd = prev.t === "num" || prev.t === "const" || prev.t === "op" && prev.v === ")";
        if (!prevIsOperandEnd) return false;
        const next = tokens[i + 1];
        if (!next) return true;
        if (next.t === "op" && next.v === ")") return true;
        if (next.t === "op" && (next.v === "*" || next.v === "/" || next.v === "^")) return true;
        const op = operandAt(i + 1);
        if (!op) return true;
        const after = tokens[i + 1 + op.len];
        if (after && after.t === "op" && after.v === "%") return true;
        return false;
      };
      const out = [];
      for (let i = 0; i < tokens.length; i++) {
        if (isPercentAt(i)) {
          let start = out.length - 1;
          if (start >= 0 && out[start].t === "op" && out[start].v === ")") {
            let depth = 0;
            while (start >= 0) {
              const t = out[start];
              if (t.t === "op" && t.v === ")") depth++;
              else if (t.t === "op" && t.v === "(") {
                depth--;
                if (depth === 0) break;
              }
              start--;
            }
            if (start < 0) {
              out.push(tokens[i]);
              continue;
            }
            if (start > 0 && out[start - 1].t === "func") start--;
          }
          const operand = out.slice(start);
          out.length = start;
          out.push({ t: "op", v: "(" }, ...operand, { t: "op", v: "/" }, { t: "num", v: 100 }, { t: "op", v: ")" });
          continue;
        }
        out.push(tokens[i]);
      }
      return out;
    }
    module2.exports = { evaluate, tokenize, FUNCS, CONSTS };
  }
});

// preload.js
var { contextBridge, ipcRenderer, webUtils } = require("electron");
var { CHANNELS, EVENTS } = require_channels();
var ALL_CHANNELS = Object.freeze((() => {
  const out = [];
  const walk = (obj) => {
    for (const v of Object.values(obj || {})) {
      if (typeof v === "string") out.push(v);
      else if (v && typeof v === "object") walk(v);
    }
  };
  walk(CHANNELS);
  return out;
})());
var MAIN_EVENTS = Object.freeze((() => {
  const AUX_ONLY = (
    /** @type {string[]} */
    [EVENTS.AUX.ACCENT, EVENTS.SPLASH.STEP, EVENTS.SPLASH.DONE]
  );
  const out = [];
  const walk = (obj) => {
    for (const v of Object.values(obj || {})) {
      if (typeof v === "string") {
        if (!AUX_ONLY.includes(v)) out.push(v);
      } else if (v && typeof v === "object") walk(v);
    }
  };
  walk(EVENTS);
  return out;
})());
var AUX_ACCENT_EVENTS = Object.freeze([EVENTS.AUX.ACCENT, EVENTS.APP.UI_PREFS_CHANGED]);
var PAGE_RULES = {
  "pin.html": {
    invoke: [CHANNELS.WIN.PIN_MOVE, CHANNELS.WIN.PIN_RESIZE, CHANNELS.WIN.PIN_CLOSE],
    events: AUX_ACCENT_EVENTS
  },
  "ruler.html": {
    invoke: [CHANNELS.WIN.RULER_RESIZE, CHANNELS.WIN.RULER_MOVE, CHANNELS.WIN.RULER_CLOSE, CHANNELS.WIN.RULER],
    events: AUX_ACCENT_EVENTS
  },
  "snip.html": {
    invoke: [CHANNELS.SNIP.FINISH],
    events: AUX_ACCENT_EVENTS
  },
  "splash.html": {
    invoke: [],
    events: [EVENTS.SPLASH.STEP, EVENTS.SPLASH.DONE]
  }
};
function currentPageName() {
  try {
    const g = typeof globalThis !== "undefined" ? globalThis : {};
    const loc = g.window && g.window.location ? g.window.location : g.location || null;
    let pn = loc ? String(loc.pathname || "") : "";
    if (!pn && loc && loc.href) pn = new URL(String(loc.href)).pathname;
    return decodeURIComponent(String(pn).replace(/\\/g, "/").split("/").pop() || "").toLowerCase();
  } catch (e) {
    return "";
  }
}
function resolvePageRule() {
  const page = currentPageName();
  if (page === "index.html" || page === "index.bundled.html") {
    return { invoke: new Set(ALL_CHANNELS), events: new Set(MAIN_EVENTS) };
  }
  const aux = PAGE_RULES[page];
  if (aux) return { invoke: new Set(aux.invoke), events: new Set(aux.events) };
  return { invoke: /* @__PURE__ */ new Set(), events: /* @__PURE__ */ new Set() };
}
function channelDenied(channel) {
  return Object.assign(new Error("未授权的 IPC 通道：" + String(channel)), { code: "CHANNEL_DENIED" });
}
var isDev = false;
try {
  const argv = Array.isArray(process.argv) ? process.argv : [];
  const arg = argv.find((a) => a.startsWith("--hehe-packaged="));
  const packaged = arg ? arg.split("=")[1] === "1" : null;
  if (packaged === null) {
    isDev = false;
  } else {
    isDev = !packaged || !!(process.env && process.env.HEHE_TEST_HOOKS === "1");
  }
} catch (e) {
  isDev = false;
}
var exprEval = null;
var exprEvalError = null;
try {
  exprEval = require_expr_eval();
} catch (e) {
  exprEvalError = e && e.message || String(e);
}
contextBridge.exposeInMainWorld("hehe", {
  invoke: (channel, ...args) => {
    if (typeof channel !== "string" || !resolvePageRule().invoke.has(channel)) {
      return Promise.reject(channelDenied(channel));
    }
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (event, cb) => {
    if (typeof event !== "string" || !resolvePageRule().events.has(event)) throw channelDenied(event);
    const handler = (_e, data) => cb(data);
    ipcRenderer.on(event, handler);
    return () => ipcRenderer.removeListener(event, handler);
  },
  getPathForFile: (file) => webUtils.getPathForFile(file),
  platform: process.platform,
  isDev,
  /* 安全表达式求值（不依赖 eval）。渲染层在 contextIsolation 下拿不到 lib/，
   * 所以在这里桥接。求值是纯函数，无副作用。
   * 加载失败时返回明确的错误，避免"静默不可用"。 */
  evalExpr: (expr) => {
    if (!exprEval) return { ok: false, error: "求值器加载失败: " + (exprEvalError || "未知原因") };
    try {
      return { ok: true, value: exprEval.evaluate(expr) };
    } catch (e) {
      return { ok: false, error: e && e.message || String(e) };
    }
  },
  versions: {
    electron: process.versions.electron,
    node: process.versions.node,
    chrome: process.versions.chrome
  }
});

