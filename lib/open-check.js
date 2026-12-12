/* 常见格式打开检查：把「这台电脑能不能顺利打开常见文件」算成一组可读结果。
 *
 * ============ 这个模块只做纯计算 ============
 * 不读 fs、不碰 Electron、不查注册表。输入是 SUPER.DETECT 的检测表
 * （appId → 可执行文件路径），输出是每个常见格式的「超级拖拽会怎么处理」。
 * 这样同一份判断既能在渲染层工具页里显示，也能被 Node 单测直接跑；
 * 更重要的是，主进程的 SUPER.INFO 也复用它挑主按钮，避免出现
 * 「检查页说能打开、真拖进去却提示安装」的两套逻辑。
 *
 * ============ 判定规则和超级拖拽保持一致 ============
 *   1. 推荐软件已安装 → 直接用（ok）
 *   2. 推荐软件没装，但备选里有一个已安装 → 用备选（ok，标记 alternative）
 *   3. 都没有，但目录里有 wingetId → 拖入后会提示安装（install）
 *   4. 都没有，但系统自带 → 先交给系统默认程序（default）
 *   5. 都没有，也没有安装包 → 只能去官网（manual）
 * 脚本与可执行文件不参与「备选替换」；压缩包不把资源管理器提为主按钮。
 *
 * UMD 形态与 file-kind.js 一致：浏览器挂 window.OpenCheck，Node 走 module.exports。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.OpenCheck = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : null), function () {
  'use strict';

  /* 每种格式只给一个「代表扩展名」用于查类型；exts 只用于界面显示。
   * 这里按用户最常遇到的文件来选，不追求穷举。 */
  const FORMATS = [
    { id: 'pdf', group: 'docs', kindId: 'pdf', ext: 'pdf', exts: ['pdf'] },
    { id: 'word', group: 'docs', kindId: 'word', ext: 'docx', exts: ['docx', 'doc'] },
    { id: 'spreadsheet', group: 'docs', kindId: 'spreadsheet', ext: 'xlsx', exts: ['xlsx', 'xls', 'csv'] },
    { id: 'slides', group: 'docs', kindId: 'slides', ext: 'pptx', exts: ['pptx', 'ppt'] },
    { id: 'image', group: 'images', kindId: 'image', ext: 'jpg', exts: ['jpg', 'png', 'webp'] },
    { id: 'vector', group: 'images', kindId: 'vector', ext: 'svg', exts: ['svg'] },
    { id: 'video', group: 'media', kindId: 'video', ext: 'mp4', exts: ['mp4', 'mkv', 'mov'] },
    { id: 'audio', group: 'media', kindId: 'audio', ext: 'mp3', exts: ['mp3', 'wav', 'flac'] },
    { id: 'archive', group: 'archives', kindId: 'archive', ext: 'zip', exts: ['zip', '7z', 'rar'] },
    { id: 'text', group: 'text', kindId: 'text', ext: 'txt', exts: ['txt', 'md', 'log'] },
    { id: 'code', group: 'text', kindId: 'code', ext: 'json', exts: ['json', 'js', 'ts'] },
    { id: 'ebook', group: 'books', kindId: 'ebook', ext: 'epub', exts: ['epub', 'mobi'] },
  ];

  const GROUPS = ['docs', 'images', 'media', 'archives', 'text', 'books'];
  const SYSTEM = '__system__';
  const PATH_RE = /^(?:[A-Za-z]:[\\/]|\\\\)/;
  const EXE_RE = /\.(?:exe|com)$/i;

  function customOf(value) {
    return !!value
      && typeof value === 'object'
      && !Array.isArray(value)
      && value.type === 'custom'
      && typeof value.path === 'string'
      && value.path.length <= 1024
      && PATH_RE.test(value.path)
      && EXE_RE.test(value.path)
      && typeof value.name === 'string'
      && value.name.trim().length > 0
      && value.name.length <= 80
      ? { type: 'custom', path: value.path, name: value.name }
      : null;
  }

  function appCanInstall(app) {
    return !!(app && app.wingetId);
  }

  /* “这个程序能不能用”不等于“检测到固定 exe”。
   * Windows 照片这类 UWP 没有固定路径，但系统自带、SUPER.OPEN 会用
   * shell.openPath 打开；只认 exe 会把它们误判成未安装。 */
  function appAvailable(app, detected, id) {
    return !!(id && (detected[id] || (app && app.alwaysAvailable)));
  }

  /**
   * 从「推荐 + 备选 + 已检测」里挑出超级拖拽真正会用的主程序。
   * 返回 id 而不是 app 对象，方便主进程继续用 appInfo 组装对外字段。
   *
   * preferred 是用户在设置页显式选中的「默认打开方式」，形状
   * { kindId: appId | '__system__' | { type:'custom', path, name } }。
   * 它**不是**另一套判断规则：仍然只从 kind.appId/altApps 里选，
   * 脚本/程序/压缩包这些安全边界照样生效；只是把「自动挑一个能用的」
   * 换成「用户指定的那个」。压缩包主按钮固定是解压，所以不接受
   * 自定义打开方式作为主按钮。
   *
   * @param {any} kind FileKind.kindOf() 的结果
   * @param {Record<string, string|null>} detected appId → exe 路径
   * @param {(id:string)=>any} appOf AppCatalog.get
   * @param {Record<string, string|object>|null} [preferred] 用户显式选择
   * @returns {{recommendedId:string|null, primaryId:string|null, installed:boolean, alternative:boolean, system:boolean, custom:object|null}}
   */
  function choosePrimary(kind, detected, appOf, preferred) {
    const map = detected || {};
    const get = typeof appOf === 'function' ? appOf : () => null;
    const recommendedId = kind && kind.appId && get(kind.appId) ? kind.appId : null;
    let primaryId = recommendedId;
    let installed = !!(recommendedId && appAvailable(get(recommendedId), map, recommendedId));
    let alternative = false;
    const pref = preferred && typeof preferred === 'object' ? preferred : {};
    const prefValue = kind && kind.id ? pref[kind.id] : null;
    const canChoose = !!kind && kind.risk !== 'script' && kind.risk !== 'executable'
      && kind.id !== 'archive' && kind.id !== 'folder';
    /* .js/.py 这类代码在 Windows 上可能被系统关联直接交给解释器执行。
     * 它们仍允许用户选择编辑器，但不能把「系统默认」当作安全主按钮。 */
    const unsafeDefault = !!(kind && kind.unsafeDefault);

    /* 系统默认关联：用户明确要求不指定软件，让 Windows 自己决定。
     * 脚本/程序/压缩包不开放：脚本会变成“执行”，程序会绕过确认，
     * 压缩包主按钮则固定走解压。 */
    if (canChoose && prefValue === SYSTEM && !unsafeDefault) {
      return {
        recommendedId, primaryId: null, installed: true,
        alternative: false, system: true, custom: null,
      };
    }

    /* 用户通过「选择其他程序…」指定的 exe。路径合法性在这里只做
     * 形状检查；是否存在、是否来自 store 的已保存偏好，由主进程再验。 */
    const custom = canChoose ? customOf(prefValue) : null;
    if (custom) {
      return {
        recommendedId, primaryId: null, installed: true,
        alternative: false, system: false, custom,
      };
    }

    /* 用户显式选择优先。下列情况不接受显式选择：
     *   · 脚本/程序：主按钮不能因为换编辑器而绕过风险提示；
     *   · 压缩包：主按钮固定是解压，不把资源管理器或第三方软件提为主按钮；
     *   · 值不在该类型的目录里：旧配置/手改 store 不能越权到别的软件。 */
    const preferredId = kind && kind.id && typeof prefValue === 'string'
      ? prefValue : null;
    /* 压缩包完全忽略显式选择：主按钮固定走内置解压，不能让旧配置或
     * 手改 store 把 7-Zip / 360 提成「主按钮」。资源管理器只是其中最
     * 明显的一个无效值，其他 appId 同样不接受。 */
    const allowed = !!preferredId
      && kind.id !== 'archive'
      && kind.id !== 'folder'
      && (preferredId === recommendedId || (kind.altApps || []).indexOf(preferredId) !== -1)
      && !!get(preferredId)
      && kind.risk !== 'script' && kind.risk !== 'executable';
    if (allowed) {
      primaryId = preferredId;
      installed = appAvailable(get(preferredId), map, preferredId);
      alternative = preferredId !== recommendedId;
      return { recommendedId, primaryId, installed, alternative, system: false, custom: null };
    }

    /* 脚本 / 程序不换主按钮：脚本必须用记事本，程序必须走文件夹确认。 */
    if (recommendedId && !installed && kind.risk !== 'script' && kind.risk !== 'executable') {
      for (const id of (kind.altApps || [])) {
        if (!id || id === recommendedId || !get(id) || !appAvailable(get(id), map, id)) continue;
        /* 资源管理器不是压缩包阅读器；把它提为主按钮只会打开默认关联。 */
        if (kind.id === 'archive' && id === 'explorer') continue;
        primaryId = id;
        installed = true;
        alternative = true;
        break;
      }
    }

    return { recommendedId, primaryId, installed, alternative, system: false, custom: null };
  }

  /**
   * 生成检查结果。依赖由调用方注入，便于单测，也避免 lib 反向 require。
   * @param {Record<string, string|null>} detected
   * @param {{kindOf:(p:string)=>any, appOf:(id:string)=>any}} deps
   * @param {Record<string, string>|null} [preferred] 用户显式选择
   * @param {{missingCustom?: Record<string, boolean>}} [opts]
   *   missingCustom：调用方用 FS.EXISTS 验证过的「自定义程序已丢失」格式；
   *   不能简单把偏好删掉，否则检查页会回退成推荐软件，而真正拖入时
   *   SUPER.INFO 仍会读到旧 store 并提示「程序已经不在了」。
   */
  function report(detected, deps, preferred, opts) {
    const kindOf = deps && deps.kindOf;
    const appOf = deps && deps.appOf;
    if (typeof kindOf !== 'function' || typeof appOf !== 'function') {
      throw new Error('OpenCheck.report 需要 kindOf 与 appOf');
    }
    const missingCustom = (opts && opts.missingCustom) || {};

    const rows = [];
    const summary = { total: 0, ready: 0, default: 0, install: 0, manual: 0, unknown: 0 };

    for (const f of FORMATS) {
      const kind = kindOf('demo.' + f.ext);
      const choice = choosePrimary(kind, detected, appOf, preferred);
      const app = choice.primaryId ? appOf(choice.primaryId) : null;
      const customMissing = !!(choice.custom && missingCustom[kind && kind.id]);
      /* 压缩包的主按钮是「解压到旁边文件夹」，由打包进应用的 7za 引擎完成，
       * 不依赖系统里装没装 7-Zip 图形界面。检查页若仍按「7-Zip 未安装」
       * 报「建议安装」，会和真正拖入后的可用状态自相矛盾。 */
      const builtinArchive = !!(kind && kind.id === 'archive');
      let status = 'unknown';
      if (customMissing) {
        /* 自定义程序已丢失时不能报「已就绪」；也不偷偷换成推荐软件，
         * 因为用户下次拖入仍会命中 SUPER.INFO 的 customMissing 分支。 */
        status = 'manual';
      } else if (builtinArchive) {
        status = 'ok';
      } else if (choice.system) {
        status = 'default';
      } else if (choice.custom) {
        status = 'ok';
      } else if (app) {
        if (choice.installed) status = 'ok';
        else if (appCanInstall(app)) status = 'install';
        else if (app.builtin) status = 'default';
        else status = 'manual';
      }

      const custom = choice.custom || null;
      rows.push({
        id: f.id,
        group: f.group,
        kindId: kind ? kind.id : f.kindId,
        exts: f.exts.slice(),
        labelZh: (kind && kind.labelZh) || f.id,
        labelEn: (kind && kind.labelEn) || f.id,
        icon: (kind && kind.icon) || 'file',
        status,
        customMissing,
        builtinArchive,
        appId: choice.primaryId,
        recommendedId: choice.recommendedId,
        alternative: choice.alternative,
        system: !!choice.system,
        custom: custom ? { type: 'custom', path: custom.path, name: custom.name } : null,
        /* 备选是系统自带（例如 Windows 照片）时，界面文案不能写“已安装的
         * Honeyview”，否则用户以为检测到了 exe 路径。 */
        alwaysAvailable: !!(app && app.alwaysAvailable),
        canInstall: appCanInstall(app),
        officialUrl: (app && app.officialUrl) || '',
        appNameZh: custom ? custom.name : ((app && app.nameZh) || ''),
        appNameEn: custom ? custom.name : ((app && app.nameEn) || ''),
        appNoteZh: (app && app.noteZh) || '',
        appNoteEn: (app && app.noteEn) || '',
      });
      summary.total++;
      if (status === 'ok') summary.ready++;
      else if (status === 'default') summary.default++;
      else if (status === 'install') summary.install++;
      else if (status === 'manual') summary.manual++;
      else summary.unknown++;
    }

    return { rows, summary };
  }

  return { FORMATS, GROUPS, choosePrimary, report };
});
