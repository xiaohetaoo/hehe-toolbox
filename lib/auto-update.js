'use strict';
/* 自动更新的**纯逻辑**部分。
 *
 * ============ 为什么不把 electron-updater 直接塞进 main.js ============
 * `electron-updater` 依赖 Electron 的 `app`/`dialog`，在普通 node 里
 * `require` 就挂。而这个项目所有测试都跑在纯 node 里。
 * 所以把「什么时候该更新 / 该不该提示 / 怎么描述状态」这些**判断**
 * 抽到这里，只把「真正下载和安装」留给 main.js 调。
 *
 * 这样能测的部分（占大多数）就有测试，剩下的调用面很薄。
 *
 * ============ 状态机 ============
 *   idle        没有在做事
 *   checking    正在查有没有新版
 *   available   查到有新版（还没下载）
 *   downloading 下载中
 *   downloaded  下载完成，**等着用户点安装**
 *   error       出错（保留原因，可重试）
 *
 * 【为什么没有 installing】安装那一步由 electron-updater 接管进程，
 * 应用会直接退出重启 —— 没必要也没有机会渲染这个状态。
 */

/** 状态机的合法转移。非法转移一律忽略并返回 false（不抛错）。 */
const TRANSITIONS = {
  idle: ['checking'],
  checking: ['available', 'idle', 'error'],
  available: ['downloading', 'idle', 'error'],
  downloading: ['downloaded', 'error'],
  downloaded: ['idle', 'error'],   // 用户装完后重启，状态回到 idle
  error: ['checking', 'idle'],
};

/**
 * 判断一个状态转移是否合法。
 * @param {string} from
 * @param {string} to
 * @returns {boolean}
 */
function canTransition(from, to) {
  const allowed = TRANSITIONS[from];
  return !!(allowed && allowed.includes(to));
}

/**
 * 状态机收到一条状态通知时该不该发给界面。
 *
 * 【为什么不是直接复用 canTransition】
 * 下载进度（`download-progress`）在 downloading 期间会连续触发几十次，
 * 每次回调都调用 `pushAutoUpdateState('downloading', { percent })`。
 * 而状态机只描述「状态**变化**」的合法边：`downloading → downloading`
 * 不在 TRANSITIONS 里，会被当成非法转移丢掉 —— 于是第一条 downloading
 * 之后的所有进度百分比都进不了界面，`AUTO_STATE` 里永远是初始的
 * undefined，用户看不到进度条在动。这是本函数存在的唯一原因。
 *
 * 允许「原状态原地刷新」：同一状态再次收到通知时只更新 info（比如
 * percent / version），不构成非法跳转，也不该被静默吞掉。跨状态仍然
 * 严格走 canTransition，乱序（如 downloaded → downloading）照旧拒绝。
 *
 * @param {string} from 当前状态
 * @param {string} to   新通知的状态
 * @returns {boolean}
 */
function shouldApplyUpdateState(from, to) {
  if (from === to) return true;
  return canTransition(from, to);
}

/**
 * 该不该做自动更新。
 *
 * 【为什么要这么多条件】自动更新是会"改用户软件"的动作，任何一个
 * 前提不满足都该静默放弃，而不是弹一堆错误 —— 用户没要求过的事，
 * 失败了不该打扰他。
 *
 * @param {{enabled?:boolean, isPackaged?:boolean, isPortable?:boolean,
 *          isStore?:boolean, hasUpdateYml?:boolean, online?:boolean}} env
 * @returns {{ok:boolean, reason:string}}
 */
function shouldAutoUpdate(env) {
  /** @type {any} */
  const e = env || {};
  /* 【商店版必须排在最前面】微软商店的硬性规定：应用内不允许自更新，
   * 更新只能由商店负责。违反这条会被拒绝上架（已在架上的会被下架）。
   *
   * 放在第一位而不是排在开关之后，是因为它不是"用户偏好"级别的判断：
   * 即使用户把开关打开、即使所有条件都满足，商店版也绝对不能自更新。
   * 排前面能保证不可能被后续条件"原谅"掉。
   *
   * 判据用 process.windowsStore —— Electron 在 MSIX/AppX 打包时会设它。 */
  if (e.isStore) return { ok: false, reason: 'store' };
  if (!e.isPackaged) return { ok: false, reason: 'dev' };
  if (e.isPortable) return { ok: false, reason: 'portable' };
  if (!e.hasUpdateYml) return { ok: false, reason: 'no-metadata' };
  if (!e.enabled) return { ok: false, reason: 'disabled' };
  if (e.online === false) return { ok: false, reason: 'offline' };
  return { ok: true, reason: 'ok' };
}

/**
 * 给用户看的状态文案（中英双语）。
 * @param {string} state
 * @param {object} [info]
 * @param {string} [info.version]  目标版本
 * @param {number} [info.percent]  下载进度 0-100
 * @param {string} [info.error]    错误原因
 * @param {string} [lang]          'zh' | 'en'
 * @returns {string}
 */
function statusText(state, info, lang) {
  const i = info || {};
  const en = lang === 'en';
  switch (state) {
    case 'idle':
      return en ? '' : '';
    case 'checking':
      return en ? 'Checking for updates…' : '正在检查更新…';
    case 'available':
      return en
        ? 'Version ' + (i.version || '?') + ' is available'
        : '发现新版本 ' + (i.version || '?');
    case 'downloading': {
      const p = typeof i.percent === 'number' ? Math.round(i.percent) : null;
      if (p == null) return en ? 'Downloading update…' : '正在下载更新…';
      return en ? 'Downloading update… ' + p + '%' : '正在下载更新… ' + p + '%';
    }
    case 'downloaded':
      return en
        ? 'Version ' + (i.version || '?') + ' is ready. Restart to install.'
        : '新版本 ' + (i.version || '?') + ' 已下载完成，重启后安装';
    case 'error':
      /* 【错误也要说人话】i.error 是技术原因，前面给一句人话概括 */
      return (en ? 'Update failed: ' : '更新失败：') + (i.error || (en ? 'unknown reason' : '未知原因'));
    default:
      return '';
  }
}

/**
 * 该不该**真的去装**。
 *
 * 【这是本模块最重要的一个判断】**下载**和**安装**是两回事：
 *   · 下载可以静默（不打扰用户，失败了也不吵）；
 *   · 安装会重启应用、中断用户手上的活 —— **必须用户明确同意**。
 * 所以 autoUpdate 开关只放开"下载"，安装永远要一次显式确认。
 *
 * @param {{downloaded?:boolean, userConfirmed?:boolean, busy?:boolean}} env
 * @returns {{ok:boolean, reason:string}}
 */
function canInstall(env) {
  /** @type {any} */
  const e = env || {};
  if (!e.downloaded) return { ok: false, reason: 'not-downloaded' };
  if (!e.userConfirmed) return { ok: false, reason: 'needs-confirm' };
  /* 【有任务在跑时不重启】用户可能正在压制 20 分钟的视频，
   * 这时重启等于把他的活扔掉。让他自己选什么时候装。 */
  if (e.busy) return { ok: false, reason: 'busy' };
  return { ok: true, reason: 'ok' };
}

/**
 * 版本比较（只处理 x.y.z 数字段，忽略预发布后缀差异）。
 * @returns {number} a>b 返回 1，a<b 返回 -1，相等返回 0
 */
function cmpVersion(a, b) {
  const pa = String(a || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

/** 状态字面量，避免调用方写字符串写错 */
const STATES = ['idle', 'checking', 'available', 'downloading', 'downloaded', 'error'];

module.exports = { canTransition, shouldApplyUpdateState, shouldAutoUpdate, statusText, canInstall, cmpVersion, STATES, TRANSITIONS };
