(function () {
    'use strict';
    const CHANNELS = {
        DIR_MOVE: {
            PRECHECK: 'dir:move-precheck',
            MOVE: 'dir:move',
        },
        ACL_LINKS: {
            ACL_DIAGNOSE: 'acl:diagnose',
            ACL_REPAIR: 'acl:repair',
            LINK_SCAN: 'link:scan',
            LINK_REMOVE: 'link:remove',
            WHO_LOCKS: 'file:who-locks',
            WHO_LOCKS_DIR: 'file:who-locks-dir',
            /* 真正的「解锁」：结束占用文件的进程，然后重试原操作。
             *
             * 【为什么单开一条通道，而不是让渲染层连调 PROC.KILL + FS.DELETE】
             * 三步之间必须原子：① 复核占用已解除 ② 结束进程 ③ 重试删除。
             * 分开调的话，中间任何一步失败，界面都会停在一个说不清的状态
             * （进程杀了但文件还是删不掉 / 文件没了但提示失败）。
             * 而且「哪些进程允许结束」这条安全判据只能有一份 ——
             * 放渲染层就等于把它交给了可以被页面脚本影响的代码。 */
            UNLOCK: 'file:unlock',
        },
        /* v0.4.2：以下 39 组与 lib/channels.js 逐字一致（缩进差两格），
         * 由 scripts/test-channels-sync.js 逐键比对值。 */
        /* ---- 应用级：窗口信息、主题/强调色/语言/热键、自启、崩溃日志入口 ---- */
        APP: {
            CRASH_CLEAR: 'app:crash-clear',
            CRASH_INFO: 'app:crash-info',
            CRASH_READ: 'app:crash-read',
            CRASH_REVEAL: 'app:crash-reveal',
            GET_AUTOSTART: 'app:get-autostart',
            GET_INFO: 'app:get-info',
            TASK_FEEDBACK: 'app:task-feedback',
            /* 启动阶段耗时（设置 → 启动性能） */
            STARTUP_REPORT: 'app:startup-report',
            /* 环境体检：PATH 条目与是否存在 */
            ENV_HEALTH: 'app:env-health',
            /* 设置 → 数据与隐私 → 恢复出厂设置（主进程专用通道） */
            FACTORY_RESET: 'app:factory-reset',
            UPDATE_HISTORY: 'app:update-history',
            SET_ACCENT: 'app:set-accent',
            SET_AUTOSTART: 'app:set-autostart',
            SET_HOTKEY: 'app:set-hotkey',
            SET_LANG: 'app:set-lang',
            SET_THEME: 'app:set-theme',
            SET_TRAY_ACTIONS: 'app:set-tray-actions',
            OPEN_TOOL_WINDOW: 'app:open-tool-window',
            /* 「全局界面偏好变了」的推送：语言 / 配色 / 深浅。
             * 由主进程在 SET_LANG / SET_ACCENT / SET_THEME 之后广播，已打开的
             * 独立工具窗口靠它跟上 —— 没有这条通道时，主窗切成英文后独立窗
             * 仍然是中文，它自己的 data-theme / data-accent 也停在旧值。 */
            UI_PREFS_CHANGED: 'app:ui-prefs-changed',
            /* 主进程写 hehe-data.json 失败的推送（见 lib/channels.js 同名条目） */
            STORE_FAIL: 'app:store-fail',
        },
        /* ---- 开机自启项（注册表 Run 键） ---- */
        AUTOSTART: {
            DELETE: 'autostart:delete',
            DISABLED_LIST: 'autostart:disabled-list',
            ENABLE: 'autostart:enable',
            /* 只读汇总：注册表 Run + 启动文件夹 + 计划任务 + 自启服务 */
            INVENTORY: 'autostart:inventory',
            LIST: 'autostart:list',
        },
        /* ---- 剪贴板读写（文本与图片） ---- */
        CLIP: {
            READ_IMAGE: 'clip:read-image',
            READ_TEXT: 'clip:read-text',
            READ_THUMB: 'clip:read-thumb',
            REMOVE_IMAGES: 'clip:remove-images',
            SAVE_IMAGE: 'clip:save-image',
            WRITE_IMAGE: 'clip:write-image',
            WRITE_TEXT: 'clip:write-text',
        },
        /* ---- 文件内容全文搜索 ---- */
        CONTENT: {
            SEARCH: 'content:search',
        },
        /* ---- 右键菜单（本项目自定义项 与 Win11 经典菜单） ---- */
        CTXMENU: {
            CLASSIC: 'ctxmenu:classic',
            CLASSIC_STATUS: 'ctxmenu:classic-status',
            LIST: 'ctxmenu:list',
            TOGGLE: 'ctxmenu:toggle',
        },
        /* ---- 高危功能门禁：开关状态与逐工具能力 ---- */
        DANGEROUS: {
            LIST: 'dangerous:list',
            SET: 'dangerous:set',
            TOOL_CAPS: 'dangerous:tool-caps',
        },
        /* ---- 开发环境（便携运行时下载与管理） ---- */
        ENV: {
            APPLY: 'env:apply',
            CATALOG: 'env:catalog',
            CLEAN: 'env:clean',
            DETECT: 'env:detect',
            INSTALL: 'env:install',
            OPEN_TERMINAL: 'env:open-terminal',
            REMOVE: 'env:remove',
            UNAPPLY: 'env:unapply',
        },
        /* ---- 系统打开/保存对话框 ---- */
        DIALOG: {
            OPEN: 'dialog:open',
            SAVE: 'dialog:save',
        },
        /* ---- 命令执行（受 CAP_GATED_CHANNELS 门禁保护） ---- */
        EXEC: {
            RUN: 'exec:run',
            STREAM: 'exec:stream',
        },
        /* ---- FFmpeg 环境与音视频处理 ---- */
        FFMPEG: {
            AUDIO_CUT: 'ffmpeg:audio-cut',
            CONVERT: 'ffmpeg:convert',
            DOWNLOAD: 'ffmpeg:download',
            FRAMES: 'ffmpeg:frames',
            HW_PROBE: 'ffmpeg:hw-probe',
            PICK: 'ffmpeg:pick',
            PRESS: 'ffmpeg:press',
            PROBE: 'ffmpeg:probe',
            REMOVE: 'ffmpeg:remove',
            STATUS: 'ffmpeg:status',
            TRIM: 'ffmpeg:trim',
        },
        /* ---- 文件系统（最大的一个域：读写/哈希/加密/分割/重命名/清理） ---- */
        FS: {
            CLEAN_JUNK: 'fs:clean-junk',
            DECRYPT_FILE: 'fs:decrypt-file',
            DEDUPE: 'fs:dedupe',
            DELETE: 'fs:delete',
            DELETE_EMPTY: 'fs:delete-empty',
            /* 逐层列出某个目录的直接子项及体积（空间分析器的下钻） */
            DIR_CHILDREN: 'fs:dir-children',
            ENCRYPT_FILE: 'fs:encrypt-file',
            EXISTS: 'fs:exists',
            HASH_FILE_MULTI: 'fs:hash-file-multi',
            HASH_TEXT_MULTI: 'fs:hash-text-multi',
            LIST: 'fs:list',
            MERGE_PARTS: 'fs:merge-parts',
            MKDIR: 'fs:mkdir',
            OPEN_PATH: 'fs:open-path',
            /* 只动本应用自己产出的东西（判据在 lib/own-files.js），不走高危门禁。
             * 与 lib/channels.js 的同名键保持一致（test-channels-sync 会校验）。 */
            OWN_DELETE: 'fs:own-delete',
            OWN_RENAME: 'fs:own-rename',
            READ_FILE_B64: 'fs:read-file-b64',
            READ_RANGE: 'fs:read-range',
            READ_TEXT: 'fs:read-text',
            RENAME: 'fs:rename',
            TX_RENAME: 'fs:tx-rename',
            COPY_TREE: 'fs:copy-tree',
            SCAN_EMPTY_DIRS: 'fs:scan-empty-dirs',
            SCAN_JUNK: 'fs:scan-junk',
            SCAN_TREE: 'fs:scan-tree',
            SHOW_ITEM: 'fs:show-item',
            SPLIT_FILE: 'fs:split-file',
            STAT: 'fs:stat',
            STAT_MULTI: 'fs:stat-multi',
            UNIQUE_PATH: 'fs:unique-path',
            WRITE_FILE_B64: 'fs:write-file-b64',
            WRITE_TEXT: 'fs:write-text',
        },
        /* ---- hosts 文件读写与备份还原 ---- */
        HOSTS: {
            BACKUP: 'hosts:backup',
            BACKUPS: 'hosts:backups',
            READ: 'hosts:read',
            RESTORE: 'hosts:restore',
            WRITE: 'hosts:write',
        },
        /* ---- 后台任务控制 ---- */
        JOB: {
            KILL: 'job:kill',
            LIST: 'job:list',
        },
        /* ---- 局域网扫描 ---- */
        LAN: {
            SCAN: 'lan:scan',
        },
        /* ---- 农历与公历互转 ---- */
        LUNAR: {
            L2S: 'lunar:l2s',
            S2L: 'lunar:s2l',
            MONTH: 'lunar:month',
        },
        /* ---- 网络诊断（接口/公网 IP/端口/测速/下载） ---- */
        NET: {
            DOWNLOAD: 'net:download',
            FLUSH_DNS: 'net:flush-dns',
            HTTP: 'net:http',
            INTERFACES: 'net:interfaces',
            PUBLIC_IP: 'net:public-ip',
            SCAN: 'net:scan',
            SPEEDTEST: 'net:speedtest',
            TCP_TEST: 'net:tcp-test',
        },
        /* ---- 便签导出 ---- */
        NOTES: {
            PDF: 'notes:pdf',
        },
        /* ---- LibreOffice 文档转换 ---- */
        OFFICE: {
            CONVERT: 'office:convert',
            STATUS: 'office:status',
        },
        /* ---- 电源计划 ---- */
        POWER: {
            LIST: 'power:list',
            SET: 'power:set',
        },
        /* ---- 进程列表与结束 ---- */
        PROC: {
            DETAIL: 'proc:detail',
            KILL: 'proc:kill',
            LIST: 'proc:list',
        },
        /* ---- 二维码生成 ---- */
        QR: {
            GENERATE: 'qr:generate',
        },
        /* ---- 屏幕录制 ---- */
        REC: {
            AUDIO_DEVICES: 'rec:audio-devices',
            PAUSE: 'rec:pause',
            RESUME: 'rec:resume',
            START: 'rec:start',
            STOP: 'rec:stop',
        },
        /* ---- 定时任务 ---- */
        SCHED: {
            ADD: 'sched:add',
            LIST: 'sched:list',
            REMOVE: 'sched:remove',
            ONCE_ADD: 'sched:once-add',
            ONCE_LIST: 'sched:once-list',
            ONCE_REMOVE: 'sched:once-remove',
        },
        /* ---- 屏幕截图与取色 ---- */
        SCREEN: {
            CAPTURE: 'screen:capture',
            CURSOR: 'screen:cursor',
        },
        /* ---- 全局文件搜索（Everything 式） ---- */
        SEARCH: {
            BUILD: 'search:build',
            ENV: 'search:env',
            ES: 'search:es',
            FREE: 'search:free',
            INDEX_STATUS: 'search:index-status',
            QUERY: 'search:query',
            QUICK: 'search:quick',
        },
        /* ---- 本地静态服务器 ---- */
        SERVER: {
            START: 'server:start',
            STATUS: 'server:status',
            STOP: 'server:stop',
        },
        /* ---- 7-Zip 压缩与解压 ---- */
        SEVEN: {
            COMPRESS: 'seven:compress',
            EXTRACT: 'seven:extract',
            LIST: 'seven:list',
            STATUS: 'seven:status',
        },
        /* ---- 用系统默认程序打开 URL/路径 ---- */
        SHELL: {
            OPEN_URL: 'shell:open-url',
        },
        /* ---- 超级拖拽：文件说明、打开、安装 ---- */
        SUPER: {
            INFO: 'super:info',
            DETECT: 'super:detect',
            OPEN: 'super:open',
            OPEN_WITH_DIALOG: 'super:open-with-dialog',
            INSTALL: 'super:install',
            INSTALL_CANCEL: 'super:install-cancel',
            INSTALL_PROGRESS: 'super:install-progress',
            OPEN_APP: 'super:open-app',
        },
        /* ---- 截图标注流程 ---- */
        SNIP: {
            FINISH: 'snip:finish',
            PIN_CLIPBOARD: 'snip:pin-clipboard',
            START: 'snip:start',
        },
        /* ---- 启动快照：首帧前一次取回所有立即可用的状态 ----
         * 之前渲染层按 keepAlive / prefs / favorites / recents / hotkeys /
         * toolOrder / dangerous / hiddenTools 分组串行 invoke，首帧要等 9 次往返。
         * 主进程的 store 已经整份在内存里，合成一次返回即可。 */
        BOOT: {
            SNAPSHOT: 'boot:snapshot',
        },
        /* ---- 应用数据存储（settings/favorites/recents 等） ---- */
        STORE: {
            GET: 'store:get',
            HEALTH: 'store:health',
            SET: 'store:set',
        },
        /* ---- Windows 服务 ---- */
        SVC: {
            ACTION: 'svc:action',
            LIST: 'svc:list',
        },
        /* ---- 系统信息：硬件、监控、磁盘健康、回收站 ---- */
        SYS: {
            BATTERY_DETAIL: 'sys:battery-detail',
            DISK_HEALTH: 'sys:disk-health',
            HW_INFO: 'sys:hw-info',
            POWER: 'sys:power',
            RECYCLE_EMPTY: 'sys:recycle-empty',
            /* 系统还原点：列出 / 创建 / 删除（删除走「系统还原点」高危能力）/ 启停保护 / 查看占用 */
            RESTORE_CREATE: 'sys:restore-create',
            RESTORE_DELETE: 'sys:restore-delete',
            RESTORE_ENABLE: 'sys:restore-enable',
            RESTORE_LIST: 'sys:restore-list',
            RESTORE_STORAGE: 'sys:restore-storage',
        },
        /* ---- 目标体积压缩 ---- */
        TARGET: {
            COMPRESS_AV: 'target:compress-av',
            EVAL_IMAGE: 'target:eval-image',
            PLAN_IMAGE: 'target:plan-image',
        },
        /* ---- 文本编码探测与重编码 ---- */
        TEXT: {
            CAN_REENCODE: 'text:can-reencode',
            DETECT_ENCODING: 'text:detect-encoding',
        },
        /* ---- 语音合成 ---- */
        TTS: {
            SPEAK: 'tts:speak',
            VOICES: 'tts:voices',
            WAV: 'tts:wav',
        },
        /* ---- 自动更新 ---- */
        UPDATE: {
            APPLY: 'update:apply',
            AVAILABLE: 'update:available',
            CHECK: 'update:check',
            CLEANUP: 'update:cleanup',
            MARK_PENDING: 'update:mark-pending',
            AUTO_STATE: 'update:auto-state',
            INSTALL_NOW: 'update:install-now',
            STATE_PUSH: 'update:auto-state-push',
        },
        /* ---- WLAN 配置与密码 ---- */
        WIFI: {
            KEY: 'wifi:key',
            PROFILES: 'wifi:profiles',
        },
        /* ---- 主窗口与贴图/标尺辅助窗口 ---- */
        WIN: {
            CLOSE: 'win:close',
            MAXIMIZE: 'win:maximize',
            MINIMIZE: 'win:minimize',
            PIN_CLOSE: 'win:pin-close',
            PIN_MOVE: 'win:pin-move',
            PIN_RESIZE: 'win:pin-resize',
            RULER: 'win:ruler',
            RULER_CLOSE: 'win:ruler-close',
            RULER_MOVE: 'win:ruler-move',
            RULER_RESIZE: 'win:ruler-resize',
            THUMBNAIL: 'win:thumbnail',
        },
        /* ---- 窗口管理（置顶/透明度/列表） ---- */
        WINMGR: {
            BOTTOM: 'winmgr:bottom',
            LIST: 'winmgr:list',
            OPACITY: 'winmgr:opacity',
            TOPMOST: 'winmgr:topmost',
            /* 与 lib/channels.js 必须逐字一致（test-channels-sync 会校验值） */
            PLACE: 'winmgr:place',
        },
        /* ---- zip 压缩与解压 ---- */
        ZIP: {
            COMPRESS: 'zip:compress',
            EXTRACT: 'zip:extract',
        },
    };
    function flatten(groups) {
        const out = {};
        const walk = (obj, prefix) => {
            for (const k of Object.keys(obj)) {
                const v = obj[k];
                if (typeof v === 'string')
                    out[prefix ? prefix + '.' + k : k] = v;
                else if (v && typeof v === 'object')
                    walk(v, prefix ? prefix + '.' + k : k);
            }
        };
        walk(groups || CHANNELS, '');
        return out;
    }
    const EVENTS = {
        JOB: { PROGRESS: 'job:progress', STREAM: 'job:stream', EXIT: 'job:exit' },
        SYS: { STATS: 'sys:stats' },
        SNIP: { OCR: 'snip:ocr', REGION: 'snip:region' },
        APP: {
            OPEN_TOOL: 'app:open-tool',
            ALREADY_RUNNING: 'app:already-running',
            UI_PREFS_CHANGED: CHANNELS.APP.UI_PREFS_CHANGED,
            STORE_FAIL: CHANNELS.APP.STORE_FAIL,
        },
        SCHED: { FIRE: 'sched:fire', ONCE_FIRED: 'sched:once-fired' },
        TRAY: { ERR: 'tray:err' },
        SERVER: { LOG: 'server:log' },
        WIN: { MAXIMIZED: 'win:maximized' },
        HOTKEY: { PRESSED: 'hotkey:pressed' },
        SETTINGS: { THEME_CHANGED: 'settings.theme-changed' },
        UPDATE: {
            AVAILABLE: CHANNELS.UPDATE.AVAILABLE,
            AUTO_STATE_PUSH: CHANNELS.UPDATE.STATE_PUSH,
        },
        SUPER: { INSTALL_PROGRESS: CHANNELS.SUPER.INSTALL_PROGRESS },
        AUX: { ACCENT: 'aux:accent' },
        SPLASH: { STEP: 'splash:step', DONE: 'splash:done' },
    };
    window.Channels = { CHANNELS, EVENTS, flatten };
})();
