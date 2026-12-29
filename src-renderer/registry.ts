(function () {
  'use strict';

  interface ModuleDef {
    id: string;
    name: string;
    nameEn: string;
    icon: string;
    desc: string;
    descEn: string;
    intro: string;
    introEn: string;
  }

  interface RegistryTool {
    id: string;
    name: string;
    nameEn?: string;
    desc?: string;
    descEn?: string;
    module?: string;
    keywords?: string[];
    icon?: string;
    lazy?: boolean;
    render?: (...args: unknown[]) => unknown;
    [key: string]: unknown;
  }

  interface SearchContext {
    t: RegistryTool;
    nameZh: string;
    nameEnNorm: string;
    name: string;
    kwList: string[];
    kws: string;
    desc: string;
    modKey: string;
  }

  const MODULES: ModuleDef[] = [
    { id: 'system',   name: '系统与硬件', nameEn: 'System & Hardware', icon: 'cpu',      desc: '硬件信息、进程管理、磁盘分析、系统维护', descEn: 'Hardware info, processes, disk analysis, maintenance',
      intro: '看清楚这台机器在干什么：谁在占 CPU 和内存、磁盘还剩多少、哪些文件最占地。也能顺手做点维护 —— 清理垃圾、管理启动项、调整窗口、按需关机重启。涉及删除和断电的动作默认关闭，要手动开。',
      introEn: 'See what the machine is doing: who is eating CPU and memory, how much disk is left, which files take the most space. Then do light maintenance — clean junk, manage startup items, arrange windows, shut down or restart on demand. Destructive actions stay off until you enable them.' },
    { id: 'file',     name: '文件处理',   nameEn: 'Files',             icon: 'folder',   desc: '哈希校验、批量重命名、加密分割、查重', descEn: 'Hashing, batch rename, encrypt & split, duplicates',
      intro: '围绕「一堆文件」的日常操作：批量改名与改扩展名、算哈希核对文件是否一致、加密与分割、找重复文件。删不掉又不知道被谁占着的时候，这里能查出来并解锁。',
      introEn: 'Everyday work on batches of files: rename in bulk, verify identity by hash, encrypt and split, find duplicates. When a file refuses to delete, this is where you find out who holds it and release it.' },
    { id: 'text',     name: '文本与编码', nameEn: 'Text & Encoding',   icon: 'type',     desc: '编解码转换、进制、文本批量处理', descEn: 'Encoding conversion, number bases, batch text ops',
      intro: '粘贴即用的文本工具箱：Base64 / URL / Unicode / HTML 实体互转、进制换算、大小写与命名风格转换、JSON 与 CSV 互转、文本统计。乱码了可以试着修回来。',
      introEn: 'Paste-and-go text utilities: Base64, URL, Unicode and HTML entity conversion, number bases, case and naming-style conversion, JSON to CSV, text statistics. And a repair tool for mojibake.' },
    { id: 'net',      name: '网络运维',   nameEn: 'Network',           icon: 'globe',    desc: '网络信息、Ping、端口、Hosts', descEn: 'Network info, ping, ports, hosts',
      intro: '查本机网络状况（IP、网关、DNS、Wi-Fi 密码），测连通性（Ping、路由追踪、测速），看端口占用与端口扫描，编辑 hosts 并刷新 DNS。下载文件也在这里排队。',
      introEn: 'Inspect the local network (IP, gateway, DNS, saved Wi-Fi passwords), test reachability (ping, traceroute, speed test), check port usage and scan ports, edit hosts and flush DNS. Downloads queue here too.' },
    { id: 'dev',      name: '开发调试',   nameEn: 'Dev Tools',         icon: 'code',     desc: '取色、二维码、HTTP、正则、计算', descEn: 'Color picker, QR codes, HTTP, regex, calculator',
      intro: '开发时的零碎需求一次给全：取色与颜色格式互转、正则实时测试、JSON 格式化、HTTP 请求调试、本地静态服务、二维码生成与识别、时间戳与单位换算。按 Ctrl+K 能从任何页面跳到任意工具。',
      introEn: 'All the small dev needs in one place: color picking and format conversion, live regex testing, JSON formatting, HTTP request debugging, a local static server, QR generate and decode, timestamps and unit conversion. Press Ctrl+K to jump to tools from anywhere.' },
    { id: 'media',    name: '多媒体处理', nameEn: 'Media',             icon: 'image',    desc: '图片批量处理、水印、拼接', descEn: 'Batch images, watermarks, stitching',
      intro: '图片和音视频的批量活：压缩、缩放、加文字或图片水印、拼接长图、去重、视频压制与裁剪、抽帧、音频截取。ffmpeg 首次使用时会引导安装。',
      introEn: 'Batch work on images and media: compress, resize, add text or image watermarks, stitch long images, dedupe, re-encode and trim video, extract frames, cut audio. ffmpeg is set up on first use with a guided installer.' },
    { id: 'office',   name: '办公文档',   nameEn: 'Office & Docs',     icon: 'file-text',desc: 'PDF 处理、Markdown、文档对比', descEn: 'PDF tools, Markdown, document diff',
      intro: 'PDF 的合并、拆分、加页码水印、提取文字与瘦身；图片转 PDF；Word / Excel / PPT 与 PDF 互转（优先用 LibreOffice，没装则走 Office）；Markdown 预览与文档对比。',
      introEn: 'Merge, split, watermark and number PDF pages, extract text, slim down file size; images to PDF; convert Word, Excel and PPT to and from PDF (LibreOffice preferred, Office as fallback); Markdown preview and document diff.' },
    { id: 'security', name: '安全与密码', nameEn: 'Security',          icon: 'lock',     desc: '密码生成、强度检测、剪贴板', descEn: 'Password generation, strength check, clipboard',
      intro: '生成强密码、检测已有密码的强度、管理剪贴板历史。剪贴板会按形态识别令牌、私钥、连接串这类敏感内容并提醒清理，也能把刚复制的路径、网址、颜色值直接变成可执行的动作。',
      introEn: 'Generate strong passwords, check the strength of existing ones, keep a clipboard history. The clipboard spots tokens, private keys and connection strings by shape and offers to purge them, and turns a copied path, URL or color into one-click actions.' },
    { id: 'life',     name: '生活辅助',   nameEn: 'Everyday',          icon: 'coffee',   desc: '番茄钟、日历农历、便签、标尺', descEn: 'Pomodoro, calendar & lunar, notes, ruler',
      intro: '和干活没直接关系、但每天都会用到的小东西：番茄钟与倒计时、带农历与节气的日历、便签待办、屏幕标尺与坐标取点、文本朗读。',
      introEn: 'The small things you reach for daily: pomodoro and countdown timers, a calendar with lunar dates and solar terms, sticky notes and to-dos, an on-screen ruler and coordinate picker, and text-to-speech.' },
    { id: 'launch',   name: '快捷启动',   nameEn: 'Launchers',         icon: 'zap',      desc: '快捷启动栏、命令收藏、全局搜索', descEn: 'Quick launch bar, saved commands, global search',
      intro: '把常用程序和命令钉在一处，点一下就启动，不必再翻开始菜单或记路径。命令收藏存的是一组可重复执行的命令行，带参数占位。',
      introEn: 'Pin the programs and commands you use often, launch them in one click — no more Start menu digging or memorizing paths. Saved commands hold reusable command lines with parameter placeholders.' },
  ];

  function modName(m: ModuleDef | null | undefined): string {
    if (!m) return '';
    const en = window.i18n && window.i18n.lang === 'en';
    return (en && m.nameEn) ? m.nameEn : m.name;
  }

  function toolName(t: RegistryTool | null | undefined): string {
    if (!t) return '';
    const en = window.i18n && window.i18n.lang === 'en';
    return (en && t.nameEn) ? t.nameEn : t.name;
  }

  function toolDesc(t: RegistryTool | null | undefined): string {
    if (!t) return '';
    const en = window.i18n && window.i18n.lang === 'en';
    return (en && t.descEn) ? t.descEn : (t.desc || '');
  }

  function modDesc(m: ModuleDef | null | undefined): string {
    if (!m) return '';
    const en = window.i18n && window.i18n.lang === 'en';
    return (en && m.descEn) ? m.descEn : (m.desc || '');
  }

  function modIntro(m: ModuleDef | null | undefined): string {
    if (!m) return '';
    const en = window.i18n && window.i18n.lang === 'en';
    const pick = en ? (m.introEn || m.descEn) : (m.intro || m.desc);
    return pick || '';
  }

  const tools: RegistryTool[] = [];
  if (typeof window !== 'undefined' && Array.isArray(window.TOOL_MANIFEST)) {
    for (const raw of window.TOOL_MANIFEST) {
      const m = raw as Partial<RegistryTool> | null;
      if (m && typeof m.id === 'string' && typeof m.name === 'string') {
        tools.push(Object.assign({}, m, { lazy: true }) as RegistryTool);
      }
    }
  }

  function register(tool: unknown): void {
    if (!tool || typeof tool !== 'object') { console.error('工具注册失败：非法对象', tool); return; }
    const t = tool as Partial<RegistryTool>;
    if (typeof t.id !== 'string' || !t.id) { console.error('工具注册失败：缺少 id', t.id); return; }
    if (typeof t.name !== 'string' || !t.name) { console.error('工具注册失败：缺少 name', t.id); return; }
    if (typeof t.render !== 'function') { console.error('工具注册失败：缺少 render', t.id); return; }
    const existing = tools.find((x) => x.id === t.id);
    if (existing) {
      if (existing.lazy) {
        delete existing.lazy;
        for (const k of Object.keys(t)) (existing as Record<string, unknown>)[k] = (t as Record<string, unknown>)[k];
        return;
      }
      console.warn('重复工具 id:', t.id);
      return;
    }
    tools.push(t as RegistryTool);
  }

  const ORDER: Record<string, string[]> = {
    system: [
      'process-manager', 'monitor', 'hw-info',
      'disk-analyze', 'junk-clean', 'empty-dir-clean',
      'disk-health',
      'restore-points',
      'quick-ops', 'scheduler', 'services-power',
      'scheduled-backup',
      'ctxmenu-manage', 'win-classic-menu',
      'autostart', 'op-history', 'window-manager', 'win-layout',
      'app-library', 'feedback',
    ],
    file: [
      'file-unlock',
      'zip-tool', 'archive-7z',
      'global-search', 'content-search',
      'open-check',
      'acl-repair',
      'link-doctor', 'dir-move',
      'batch-rename', 'batch-ext',
      'dedupe', 'hash-tool',
      'file-split', 'file-crypt',
    ],
    text: [
      'base64', 'url-codec', 'unicode-convert', 'html-entity', 'hex-ascii',
      'mojibake-fix',
      'radix', 'timestamp',
      'text-stats', 'text-batch', 'case-convert',
      'zh-convert', 'csv-json',
      'local-notes', 'tts',
    ],
    net: [
      'net-info', 'subnet-calc', 'ping-test', 'lan-scan', 'tracert',
      'port-occupy', 'port-test', 'port-scan',
      'downloader', 'speedtest',
      'hosts-edit', 'wifi-password',
    ],
    dev: [
      'json-format', 'regex-test', 'jwt-debug',
      'calculator', 'cron-parser', 'unit-convert',
      'http-client', 'static-server',
      'color-convert', 'color-picker',
      'coords-picker', 'qr-generate', 'qr-scan', 'random-gen',
      'tool-chain',
      'env-manager',
    ],
    media: [
      'snip-tool', 'screen-rec',
      'img-compress', 'target-size',
      'screenshot-ocr', 'batch-ocr',
      'img-batch', 'img-watermark',
      'img-stitch', 'img-dedup', 'exif-view',
      'img-scramble',
      'av-convert', 'video-press', 'video-trim', 'video-frames', 'audio-cut', 'av-info',
      'ffmpeg-setup',
    ],
    office: [
      'pdf-tools', 'pdf2img', 'img2pdf', 'pdf-office-convert',
      'pdf-pages', 'pdf-watermark', 'pdf-extract-text', 'pdf-slim',
      'doc-preview', 'markdown-preview',
      'diff-tool', 'diff3', 'translate',
    ],
    security: [
      'password-gen', 'password-strength',
      'clipboard-history',
    ],
    launch: ['quick-launch', 'command-collection'],
    life: [
      'pomodoro', 'notes',
      'calendar-lunar', 'festival', 'screen-ruler',
    ],
  };

  function rank(mid: string, id: string): number {
    const list = ORDER[mid];
    if (!list) return Number.MAX_SAFE_INTEGER - 1;
    const i = list.indexOf(id);
    return i === -1 ? Number.MAX_SAFE_INTEGER - 1 : i;
  }

  function byModule(mid: string): RegistryTool[] {
    return tools
      .filter((t) => t.module === mid)
      .map((t, i) => ({ t, i }))
      .sort((a, b) => (rank(mid, a.t.id) - rank(mid, b.t.id)) || (a.i - b.i))
      .map((x) => x.t);
  }

  function get(id: string): RegistryTool | undefined {
    return tools.find((t) => t.id === id);
  }

  function norm(s: unknown): string {
    return String(s == null ? '' : s).toLowerCase();
  }

  const PY = (typeof window !== 'undefined' && window.Pinyin) || null;
  const pyKey = (s: string): string => (PY ? PY.toInitialKey(s) : '');
  const pyCache = new Map<string, string>();

  function pyOfTool(t: RegistryTool): string {
    if (pyCache.has(t.id)) return pyCache.get(t.id) || '';
    const key = pyKey(t.name);
    pyCache.set(t.id, key);
    return key;
  }

  function searchContext(t: RegistryTool): SearchContext {
    const nameZh = norm(t.name);
    const nameEnNorm = norm(t.nameEn || '');
    const name = norm(t.name + ' ' + (t.nameEn || ''));
    const kwList = (t.keywords || []).map(norm);
    const kws = kwList.join(' ');
    const desc = norm((t.desc || '') + ' ' + (t.descEn || ''));
    const modDef = MODULES.find((m) => m.id === t.module);
    const modKey = norm(modDef ? (modDef.name + ' ' + (modDef.nameEn || '')) : '');
    return { t, nameZh, nameEnNorm, name, kwList, kws, desc, modKey };
  }

  /** @type {Array<[number, (c: { nameZh: string; nameEnNorm: string; kwList: string[]; name: string; kws: string; modKey: string; desc: string }, tk: string) => boolean]>} */
  const SEARCH_TIERS: Array<[number, (c: SearchContext, tk: string) => boolean]> = [
    [100, (c, tk) => c.nameZh === tk || (!!c.nameEnNorm && c.nameEnNorm === tk)],
    [80, (c, tk) => c.nameZh.startsWith(tk) || (!!c.nameEnNorm && c.nameEnNorm.startsWith(tk))],
    [70, (c, tk) => c.kwList.includes(tk)],
    [60, (c, tk) => c.name.includes(tk)],
    [40, (c, tk) => c.kws.includes(tk)],
    [30, (c, tk) => c.modKey.includes(tk)],
    [20, (c, tk) => c.desc.includes(tk)],
  ];

  function scoreToken(c: SearchContext, tk: string): number {
    for (const [score, test] of SEARCH_TIERS) {
      if (test(c, tk)) return score;
    }
    if (tk.length < 2) return 0;
    if (!/^[a-z]+$/.test(tk)) return 0;
    return pyOfTool(c.t).includes(tk) ? 15 : 0;
  }

  function search(q: string): RegistryTool[] {
    const raw = norm(q).trim();
    if (!raw) return [];
    const tokens = raw.split(/\s+/).filter(Boolean);
    const scored: Array<{ tool: RegistryTool; score: number }> = [];
    for (const t of tools) {
      const c = searchContext(t);
      let total = 0;
      let ok = true;
      for (const tk of tokens) {
        const s = scoreToken(c, tk);
        if (!s) { ok = false; break; }
        total += s;
      }
      if (!ok) continue;
      if (c.nameZh.includes(raw) || c.nameEnNorm.includes(raw)) total += 60;
      scored.push({ tool: t, score: total });
    }
    return scored
      .sort((a, b) => b.score - a.score || norm(a.tool.name).localeCompare(norm(b.tool.name)))
      .map((s) => s.tool);
  }

  window.Registry = { MODULES, register, byModule, get, all: tools, search, ORDER, modName, modDesc, modIntro, toolName, toolDesc } as unknown as RegistryLike;
})();