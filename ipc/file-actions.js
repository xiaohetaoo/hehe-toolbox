'use strict';
/* 超级拖拽的主进程能力：读文件信息、检测已安装软件、打开、winget 安装。
 *
 * ============ 为什么单独一个 IPC 域 ============
 * drop-open.js 是渲染层路由，不能直接碰 fs / shell / 子进程。超级拖拽需要
 * 「看文件 → 判断类型 → 找本机软件 → 打开/安装」这一整条链，全部放在主进程
 * 才能保证：
 *   · 渲染层不能传任意 exe 路径来执行（只认 lib/app-catalog.js 的白名单）；
 *   · winget 安装只认目录里的 appId，不能变成任意包安装入口；
 *   · 文件信息与预览地址由主进程统一生成，避免渲染层自己拼 file:// 出错。
 *
 * ============ 安全边界 ============
 *   · SUPER.OPEN 的 appId 必须是 APPS 里的键；exe 路径只从检测结果里取，
 *     不接受渲染层传路径。
 *   · SUPER.INSTALL 的 appId 同上；没有 wingetId 的软件只回官网地址。
 *   · SUPER.OPEN_WITH_DIALOG 只打开 Windows 的「打开方式」对话框，不直接执行。
 *   · 不自动运行 exe/msi/bat/ps1；界面层负责二次确认。
 */

const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const CH = require('../lib/channels').CHANNELS;
const FileKind = require('../lib/file-kind');
const AppCatalog = require('../lib/app-catalog');
const { spawnDetached } = require('../lib/spawn-detached');

module.exports = function register(deps) {
  const { handle, send, fs, fsp, path, shell } = deps;

  /* 每个进程只检测一次，安装成功后 force 重探。 */
  let detectCache = { at: 0, map: null };
  const DETECT_TTL = 30 * 1000;
  const installing = new Set();

  function envVal(name) {
    const k = Object.keys(process.env).find((x) => x.toLowerCase() === String(name).toLowerCase());
    return k ? process.env[k] : '';
  }

  /* 展开 %ProgramFiles% / %LOCALAPPDATA% 这类变量。值里的变量名大小写
   * 不固定（Windows 环境变量本身不区分大小写），所以不能直接 process.env[k]。 */
  function expandPath(p) {
    return String(p || '').replace(/%([^%]+)%/g, (_, k) => envVal(k));
  }

  function firstExisting(paths) {
    for (const raw of (paths || [])) {
      const p = expandPath(raw);
      if (!p) continue;
      try { if (fs.existsSync(p)) return p; } catch (e) { /* 忽略不可访问路径 */ }
    }
    return null;
  }

  /* 只查目录里登记过的路径；不扫盘、不读注册表。
   * 返回 appId → 可执行文件路径（检测不到就是 null）。 */
  function detectAll(force) {
    const now = Date.now();
    if (!force && detectCache.map && now - detectCache.at < DETECT_TTL) return detectCache.map;
    const map = {};
    for (const id of AppCatalog.all()) {
      const app = AppCatalog.get(id);
      map[id] = firstExisting(app && app.paths);
    }
    detectCache = { at: now, map };
    return map;
  }

  function appInfo(id) {
    const a = AppCatalog.get(id);
    if (!a) return null;
    return {
      id,
      nameZh: a.nameZh,
      nameEn: a.nameEn,
      noteZh: a.noteZh,
      noteEn: a.noteEn,
      sizeZh: a.sizeZh,
      sizeEn: a.sizeEn,
      officialUrl: a.officialUrl,
      wingetId: a.wingetId || null,
      canInstall: !!a.wingetId,
      builtin: !!a.builtin,
      discontinued: !!a.discontinued,
    };
  }

  function withAlternatives(kind, detected) {
    const ids = [];
    if (kind.appId) ids.push(kind.appId);
    for (const id of (kind.altApps || [])) if (ids.indexOf(id) === -1) ids.push(id);
    return ids.map((id) => {
      const info = appInfo(id);
      if (!info) return null;
      return Object.assign(info, { installed: !!detected[id], exePath: detected[id] || null });
    }).filter(Boolean);
  }

  /* 批量取文件说明。上限 500：多文件总览够用，也防止一次拖整个盘进来
   * 把主进程的 stat 队列占满。 */
  handle(CH.SUPER.INFO, async (e, paths) => {
    const list = Array.isArray(paths) ? paths : [paths];
    if (list.length > 500) throw new Error('一次最多查看 500 个文件，请分批拖入');
    const detected = detectAll(false);
    const out = new Array(list.length);
    let idx = 0;
    async function worker() {
      while (true) {
        const i = idx++;
        if (i >= list.length) return;
        const p = list[i];
        if (typeof p !== 'string' || !path.isAbsolute(p)) {
          out[i] = { path: p, error: '需要绝对路径' };
          continue;
        }
        let st = null;
        try { st = await fsp.stat(p); } catch (err) { st = null; }
        const isDir = !!(st && st.isDirectory());
        const kind = FileKind.kindOf(p, { isDir });
        const recommended = kind.appId ? appInfo(kind.appId) : null;
        const alternatives = withAlternatives(kind, detected);
        let primary = recommended;
        let installed = !!(kind.appId && detected[kind.appId]);

        /* 「本地已经有软件就直接打开」不能只看默认推荐：用户可能装的是
         * VLC 而不是 PotPlayer，或 WPS 而不是 Office。默认软件没装、但
         * 备选里有一个已装的，就把那个已装的提为主按钮；推荐文案仍然保留
         * 默认值，方便「更多」里解释为什么推荐它。
         * 脚本不参与：脚本的主按钮必须是记事本，不能因为装了 VS Code
         * 就把「用记事本打开」换成别的程序。 */
        if (recommended && !installed && kind.risk !== 'script' && kind.risk !== 'executable') {
          const alt = alternatives.find((a) => a && a.installed
            && a.id !== kind.appId
            /* 资源管理器不是压缩包阅读器；把它提为主按钮只会打开默认关联。 */
            && !(kind.id === 'archive' && a.id === 'explorer'));
          if (alt) {
            primary = appInfo(alt.id);
            installed = true;
          }
        }
        let previewUrl = null;
        if (!isDir && (kind.preview === 'image' || kind.preview === 'video' || kind.preview === 'audio')) {
          try { previewUrl = pathToFileURL(p).href; } catch (err) { previewUrl = null; }
        }
        out[i] = {
          path: p,
          name: path.basename(p),
          ext: kind.ext,
          size: st ? st.size : 0,
          mtime: st ? st.mtimeMs : 0,
          isDir,
          kind,
          recommended,
          primary,
          installed,
          exePath: installed && primary ? detected[primary.id] : null,
          alternatives,
          previewUrl,
        };
      }
    }
    const workers = Array.from({ length: Math.min(8, list.length) }, () => worker());
    await Promise.all(workers);
    return out;
  });

  handle(CH.SUPER.DETECT, async () => ({ detected: detectAll(true) }));

  handle(CH.SUPER.OPEN, async (e, p, appId) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('需要绝对路径');
    await fsp.stat(p);
    if (appId) {
      const app = AppCatalog.get(appId);
      if (!app) throw new Error('不在推荐软件目录里的应用：' + appId);
      const detected = detectAll(false);
      const exe = detected[appId];
      if (!exe) {
        /* 系统自带但没有固定路径的应用（照片 / 3D 查看器 / 资源管理器）
         * 交给 shell.openPath 走默认关联；失败会返回错误字符串。 */
        if (app.builtin) {
          const err = await shell.openPath(p);
          if (err) throw new Error(err);
          return { ok: true, appId, default: true };
        }
        throw new Error('没有找到 ' + (app.nameZh || appId) + '，请先安装');
      }
      /* 资源管理器用它打开文件夹最自然；直接 spawn explorer.exe 会忽略参数。 */
      if (appId === 'explorer') {
        const err = await shell.openPath(p);
        if (err) throw new Error(err);
        return { ok: true, appId, default: true };
      }
      const child = spawnDetached(exe, [p], { detached: true, stdio: 'ignore' });
      if (!child) throw new Error('启动失败：' + exe);
      return { ok: true, appId, exe };
    }
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
    return { ok: true, default: true };
  });

  handle(CH.SUPER.OPEN_WITH_DIALOG, async (e, p) => {
    if (typeof p !== 'string' || !path.isAbsolute(p)) throw new Error('需要绝对路径');
    await fsp.stat(p);
    const child = spawnDetached('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', p], { detached: true, stdio: 'ignore' });
    if (!child) throw new Error('无法打开「选择其他应用」窗口');
    return true;
  });

  /* winget 位置：优先标准别名，再用 where.exe 兜底。
   * 打包成 MSIX 时 PATH 可能不完整，所以不能只依赖 spawn('winget')。 */
  let wingetPathCache = null;
  async function findWinget() {
    if (wingetPathCache) return wingetPathCache;
    const local = path.join(envVal('LOCALAPPDATA'), 'Microsoft', 'WindowsApps', 'winget.exe');
    if (local && fs.existsSync(local)) { wingetPathCache = local; return local; }
    const found = await new Promise((resolve) => {
      const child = spawn('where.exe', ['winget'], { windowsHide: true });
      let out = '';
      child.stdout.on('data', (d) => { out += d.toString('utf8'); });
      child.on('error', () => resolve(null));
      child.on('close', (code) => {
        if (code !== 0) return resolve(null);
        const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
        resolve(first || null);
      });
    });
    /* 只缓存成功路径：用户中途装好 App Installer 后，下次点安装还能找到。 */
    if (found) wingetPathCache = found;
    return found;
  }

  function stripAnsi(s) {
    return String(s || '').replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  }

  /* 安装推荐软件。只接受目录里的 appId；没有 wingetId 的软件回退官网。
   *
   * 进度：winget 的输出不稳定（有时有百分比，有时只有转圈），所以
   *   · 能解析到百分比就发 percent；
   *   · 否则只发阶段文案，界面显示不确定进度。
   * 不用 `--silent` 的安装器可能弹自己的窗口；nullsoft 的 /S 足够安静。
   */
  handle(CH.SUPER.INSTALL, async (e, appId) => {
    const app = AppCatalog.get(appId);
    if (!app) throw new Error('不在推荐软件目录里的应用：' + appId);
    if (!app.wingetId) {
      return { ok: false, fallback: true, officialUrl: app.officialUrl, error: '这个软件需要从官网下载' };
    }
    if (detectAll(false)[appId]) return { ok: true, installed: true, already: true };
    if (installing.has(appId)) return { ok: false, busy: true, error: '这个软件正在安装，请稍候' };
    const winget = await findWinget();
    if (!winget) {
      return { ok: false, fallback: true, officialUrl: app.officialUrl, error: '这台电脑没有可用的 winget，请从官网下载' };
    }

    installing.add(appId);
    const emit = (data) => {
      try { send(CH.SUPER.INSTALL_PROGRESS, Object.assign({ appId }, data)); } catch (err) { /* 窗口关了就不推 */ }
    };
    emit({ phase: 'starting', message: '正在准备安装…' });

    const args = [
      'install', '--id', app.wingetId, '--exact',
      '--silent', '--accept-package-agreements', '--accept-source-agreements',
      '--disable-interactivity',
    ];
    let tail = '';
    const result = await new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const done = (r) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(r);
      };
      let child;
      try {
        child = spawn(winget, args, { windowsHide: true });
      } catch (err) {
        done({ code: -1, error: (err && err.message) || String(err) });
        return;
      }
      /* UAC 弹窗可能一直等用户点“是”，没有超时会让 installing 集合永远占着。 */
      timer = setTimeout(() => {
        try { child.kill(); } catch (err) { /* 已经退出 */ }
        done({ code: -1, error: '安装超时（10 分钟）；如果弹出了系统权限窗口，请允许后重试' });
      }, 10 * 60 * 1000);
      let lastEmit = 0;
      const onData = (buf) => {
        const text = stripAnsi(buf.toString('utf8'));
        tail = (tail + text).slice(-4000);
        const now = Date.now();
        const m = text.match(/(\d{1,3})\s*%/);
        if (now - lastEmit > 250) {
          lastEmit = now;
          if (m) emit({ phase: 'installing', percent: Math.max(0, Math.min(100, Number(m[1]))) });
          else emit({ phase: 'installing', message: '正在安装，请稍候…' });
        }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', (err) => done({ code: -1, error: (err && err.message) || String(err) }));
      child.on('close', (code) => done({ code }));
    });

    installing.delete(appId);
    detectCache = { at: 0, map: null };
    const detected = detectAll(true);
    if (result.code === 0 && detected[appId]) {
      emit({ phase: 'done', percent: 100, message: '安装完成' });
      return { ok: true, installed: true, exePath: detected[appId] };
    }
    if (result.code === 0) {
      emit({ phase: 'done', message: '安装完成，但没有找到程序路径' });
      return { ok: true, installed: false, needsCheck: true, error: '安装完成，但没有找到程序路径；请重试打开' };
    }
    const err = result.error || tail.trim().split(/\r?\n/).slice(-3).join('\n') || '安装失败';
    emit({ phase: 'error', message: err });
    return { ok: false, fallback: true, officialUrl: app.officialUrl, error: err };
  });
};
