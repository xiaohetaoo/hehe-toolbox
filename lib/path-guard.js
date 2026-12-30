"use strict";
/* 破坏性操作的文件路径安全网。
 *
 * 背景：项目里有一批「写文件 / 删文件」的 IPC（fs:delete、fs:write-text、
 * fs:merge-parts、图片压缩输出…），它们的路径参数直接来自渲染层。
 * 一旦路径可以被构造（用户手输、清单文件里的字段、工具自己拼出来的名字），
 * 就可能：
 *   - 覆盖用户已有文件（静默毁数据）
 *   - 删除系统目录 / 用户文档目录
 *   - 通过 .. 写出目标目录
 *
 * 本模块提供三件事（纯函数，便于单测）：
 *   1) isSafeOutputName(name)   —— 文件名是否安全（无路径分隔符/设备名/ADS/穿越）
 *   2) resolveInside(root, rel) —— 把相对路径解析到 root 内，越界则抛错
 *   3) assertNotCritical(p)     —— 拒绝删除/覆盖系统关键目录
 *
 * 与 lib/archive-guard.js 的关系：archive-guard 负责「压缩包条目」，
 * 本模块负责「运行时用户路径」。两者都做 Windows 特有的名字检查。
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.CRITICAL_DIRS = exports.DEVICE_NAMES = void 0;
exports.criticalDirs = criticalDirs;
exports.resetCriticalDirs = resetCriticalDirs;
exports.err = err;
exports.isDriveRelativePath = isDriveRelativePath;
exports.checkFileName = checkFileName;
exports.isSafeOutputName = isSafeOutputName;
exports.resolveInside = resolveInside;
exports.ensureDirectoryInside = ensureDirectoryInside;
exports.ensureDirectoryInsideTracked = ensureDirectoryInsideTracked;
exports.normalizeForCompare = normalizeForCompare;
exports.resolveReal = resolveReal;
exports.canonical = canonical;
exports.isCriticalPath = isCriticalPath;
exports.isProtectedForModify = isProtectedForModify;
exports.isProtectedOutputDir = isProtectedOutputDir;
exports.isCriticalForOverwrite = isCriticalForOverwrite;
exports.isCriticalDeep = isCriticalDeep;
exports.stringPathOrError = stringPathOrError;
exports.usersBoundary = usersBoundary;
exports.inOtherUserHome = inOtherUserHome;
exports.checkDeletable = checkDeletable;
exports.checkOverwritable = checkOverwritable;
const path = require("path");
const fs = require("fs");
const os = require("os");
/* Windows 保留设备名：写到这些名字会命中设备而不是文件 */
exports.DEVICE_NAMES = new Set([
    'con', 'prn', 'aux', 'nul', 'conin$', 'conout$', 'clock$',
    'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
    'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
    'com¹', 'com²', 'com³', 'lpt¹', 'lpt²', 'lpt³'
]);
/* 系统关键目录：即使用户有删除权限，也不允许在这里做递归删除/覆盖。
 * 这些目录一旦被清空，系统可能无法启动或用户资料永久丢失。
 *
 * 只保护**目录本身**，不保护其所有子目录：
 *   - C:\Users 被清空 = 所有用户资料消失（必须挡）
 *   - C:\Users\某用户\Documents 被删 = 灾难（也该挡）
 * 但如果把 C:\Users 下的每个子目录都算成关键目录，
 * 用户在桌面上的正常删除都会被拦，那就成了误伤。
 * 折中：关键目录本身 + 其**直接子目录**（一层）视为危险，
 * 更深的层级交给「不能删盘符根」和「不能删主目录」这两条兜底。 */
/* 【盘符不能硬编码】早期把九个关键目录全写死在 C 盘。
 * Windows 装在 D:\ 时，整张安全网对系统目录**完全失效**。
 * 改为从环境变量动态取（SystemRoot / ProgramFiles / ProgramW6432 / ProgramData
 * 都是系统给的权威值，装哪个盘就是哪个盘），再按「系统卷根」拼出固定项。 */
function collectEnvSystemDirs(dirs) {
    const envDirs = [
        process.env.SystemRoot,
        process.env.windir,
        process.env.ProgramFiles,
        process.env['ProgramFiles(x86)'],
        process.env.ProgramW6432,
        process.env.ProgramData,
        process.env.ALLUSERSPROFILE
    ];
    for (const d of envDirs) {
        if (d && typeof d === 'string' && path.isAbsolute(d))
            dirs.add(path.resolve(d));
    }
}
function collectUserDirs(dirs) {
    try {
        const home = os && os.homedir ? os.homedir() : '';
        if (!home || !path.isAbsolute(home))
            return;
        const h = path.resolve(home);
        dirs.add(h);
        const up = path.dirname(h);
        if (up && path.dirname(up) === path.parse(up).root)
            dirs.add(up);
    }
    catch (e) { /* 取不到家目录时忽略 */ }
}
function collectVolumeFixedDirs(dirs) {
    const sysRoot = path.resolve(process.env.SystemRoot || process.env.windir || 'C:\\Windows');
    const volRoot = path.parse(sysRoot).root;
    for (const n of ['Boot', 'Recovery', 'System Volume Information', '$Recycle.Bin']) {
        dirs.add(path.join(volRoot, n));
    }
}
function computeCriticalDirs() {
    const dirs = new Set();
    collectEnvSystemDirs(dirs);
    collectUserDirs(dirs);
    collectVolumeFixedDirs(dirs);
    if (dirs.size === 0) {
        dirs.add('C:\\Windows');
        dirs.add('C:\\Program Files');
    }
    return [...dirs];
}
let _criticalDirsCache = null;
function criticalDirs() {
    if (!_criticalDirsCache)
        _criticalDirsCache = computeCriticalDirs();
    return _criticalDirsCache;
}
/* 【在线盘符列表必须缓存】isProtectedForModify 与 isCriticalDeep 都要对 26 个
 * 盘符各做一次 fs.existsSync（同步、阻塞主进程），而这两个函数是
 * checkDeletable / checkOverwritable 的必经之路 —— 批量删文件、批量写文件时
 * 每个路径都要付 26 次同步调用（500 个文件 = 1.3 万次）。
 * 盘符在运行期几乎不变（插 U 盘才变），缓存 30 秒足够。 */
let _volumesCache = null;
let _volumesAt = 0;
const VOLUMES_TTL_MS = 30000;
function existingVolumes() {
    const now = Date.now();
    if (_volumesCache && now - _volumesAt < VOLUMES_TTL_MS)
        return _volumesCache;
    const out = [];
    for (let i = 0; i < 26; i++) {
        const vol = String.fromCharCode(65 + i) + ':\\';
        try {
            if (fs.existsSync(vol))
                out.push(vol);
        }
        catch (e) { /* 读不到就当作不存在 */ }
    }
    _volumesCache = out;
    _volumesAt = now;
    return out;
}
/* 测试用：环境变量变更后强制重算（盘符缓存一并清掉，否则测试里改环境变量后
 * 仍然读到旧盘符列表）。 */
function resetCriticalDirs() { _criticalDirsCache = null; _volumesCache = null; _volumesAt = 0; }
/* 保持旧名字可用（外部可能有引用），但求值走动态计算。
 * 【ownKeys 必须带上 'length'】Proxy 的不变量要求：目标（这里是数组）自己的
 * 不可配置属性必须出现在 ownKeys 结果里，而数组的 length 正是不可配置的。
 * 原来只返回 Object.keys(criticalDirs())（不含 length），于是
 * `Object.keys(CRITICAL_DIRS)` / `for...in` 直接抛
 *   TypeError: 'ownKeys' on proxy: trap result did not include 'length'
 * （实测）。同理 length 的描述符不能报成 configurable:true。
 * for...of / 索引 / length / JSON.stringify 走的是别的 trap，不受影响。 */
exports.CRITICAL_DIRS = new Proxy([], {
    get(_t, k) {
        if (k === 'length')
            return criticalDirs().length;
        if (k in criticalDirs())
            return criticalDirs()[k];
        return undefined;
    },
    has(_t, k) { return k in criticalDirs() || k === 'length'; },
    ownKeys() { return ['length', ...Object.keys(criticalDirs())]; },
    getOwnPropertyDescriptor(_t, k) {
        if (k === 'length')
            return { value: criticalDirs().length, enumerable: false, configurable: false, writable: true };
        const v = criticalDirs()[k];
        return v === undefined ? undefined : { value: v, enumerable: true, configurable: true, writable: false };
    }
});
/* 造一个带 code/advice 的 Error。
 * 这两个字段是本项目 IPC 错误载荷的约定（见 lib/errors.js 的 toPayload），
 * 调用方普遍按 e.code 分支处理，所以它们必须挂在 Error 上。 */
function err(code, message, advice) {
    /** @type {Error & { code?: string, advice?: string }} */
    const e = new Error(message);
    e.code = code;
    if (advice)
        e.advice = advice;
    return e;
}
/* 【盘符相对写法 `C:foo` 同样有歧义】
 * `C:` 已被 checkDeletable / checkOverwritable / isProtectedForModify 单独拒绝，
 * 但 `C:foo` 不是盘符根，`path.resolve` 会把它解析成「C 盘当前目录下的 foo」——
 * 本进程的当前目录通常是应用安装目录。用户本意却是 `C:\foo`。
 * 删除、覆盖、改权限、目录搬家都不能接受这种写法。 */
function isDriveRelativePath(p) {
    return typeof p === 'string' && /^[A-Za-z]:(?![\\/])/.test(p.trim());
}
/* 文件名安全检查。返回 null 表示通过，否则返回 {code, reason}。
 * 只检查「单个文件名」，不含目录部分。 */
function checkFileName(rawName) {
    const name = String(rawName == null ? '' : rawName);
    if (!name)
        return { code: 'EMPTY_NAME', reason: '文件名为空' };
    if (name.length > 255)
        return { code: 'NAME_TOO_LONG', reason: '文件名过长（>255 字符）' };
    // 路径分隔符：单个文件名里不允许出现，否则可以写到子目录去
    if (/[\\/]/.test(name))
        return { code: 'SEPARATOR', reason: '文件名不能包含路径分隔符：' + name };
    if (name === '.' || name === '..')
        return { code: 'TRAVERSAL', reason: '文件名非法：' + name };
    // NTFS 附加数据流
    if (name.includes(':'))
        return { code: 'ADS', reason: '文件名不能包含冒号（NTFS ADS）：' + name };
    // 尾随点/空格：Windows 会静默截断，可能与别的文件同名
    if (/[. ]$/.test(name))
        return { code: 'TRAILING_DOT', reason: '文件名不能以点或空格结尾：' + name };
    // Windows 非法字符
    if (/[<>:"|?*]/.test(name))
        return { code: 'ILLEGAL_CHAR', reason: '文件名含 Windows 非法字符：' + name };
    // 控制字符
    if (/[\x00-\x1f]/.test(name))
        return { code: 'ILLEGAL_CHAR', reason: '文件名含控制字符' };
    // 设备名（去掉扩展名后比较，CON.txt 也命中；Windows 还会裁掉基名末尾的空格，CON .txt 同样命中）
    const base = name.split('.')[0].replace(/[. ]+$/, '').toLowerCase();
    if (exports.DEVICE_NAMES.has(base))
        return { code: 'DEVICE_NAME', reason: '文件名是 Windows 保留设备名：' + name };
    return null;
}
function isSafeOutputName(name) { return checkFileName(name) === null; }
/* 把相对路径解析到 root 之内。越界（.. 或绝对路径）则抛错。
 * 用于「清单文件里的名字」「解压条目名」这类可控字段。
 *
 * 注意：这里**不**逐段禁止 '..'——path.resolve 之后判断最终位置是否还在 root 内
 * 就够了，既安全又不会误伤 'a/b/../c.txt' 这种合法写法。
 * 但对 Windows 特有的危险段（设备名、ADS、非法字符）仍然逐段拒绝。 */
function resolveInside(root, rel) {
    const rootAbs = path.resolve(root);
    const relStr = String(rel == null ? '' : rel).replace(/\\/g, '/');
    if (!relStr)
        throw err('EMPTY_PATH', '路径为空');
    if (relStr.startsWith('//'))
        throw err('UNC_PATH', '不接受 UNC 网络路径');
    if (/^[a-zA-Z]:/.test(relStr) || relStr.startsWith('/')) {
        throw err('ABS_PATH', '不接受绝对路径：' + relStr);
    }
    const segs = relStr.split('/').filter(s => s !== '' && s !== '.');
    // Windows 特有的危险段逐个拒绝（设备名/ADS/非法字符/尾随点）
    for (const s of segs) {
        if (s === '..')
            continue; // 交给 resolve 后的越界检查
        const bad = checkFileName(s);
        if (bad)
            throw err(bad.code, bad.reason);
    }
    const abs = path.resolve(rootAbs, ...segs);
    /* 【root 本身以分隔符结尾时不能再拼一个】
     * 用户把输出/解压目录选成盘符根（「解压到 D:\」是很常见的操作）时，
     * path.resolve('D:\\') 仍是 'D:\\'，再拼 path.sep 得到 'D:\\\\'，
     * 而 'D:\\a.txt' 不以 'D:\\\\' 开头 → 误判越界，报
     * 「条目将写到目标目录之外：a.txt」，功能直接不可用且报错看不懂。
     * 目录路径（D:\out）不受影响，所以这个 bug 只在盘符根上出现。 */
    const prefix = rootAbs.endsWith(path.sep) ? rootAbs : rootAbs + path.sep;
    if (abs !== rootAbs && !abs.startsWith(prefix)) {
        throw err('ESCAPE', '路径超出允许的目录范围');
    }
    return abs;
}
/* Create an archive directory without following existing links below its root.
 * The selected root may itself be an alias; all descendants use its real path. */
async function ensureDirectoryInside(root, rel) {
    const target = resolveInside(root, rel);
    await fs.promises.mkdir(root, { recursive: true });
    const realRoot = await fs.promises.realpath(root);
    const relative = path.relative(path.resolve(root), target);
    let current = realRoot;
    for (const segment of relative.split(path.sep).filter(Boolean)) {
        current = path.join(current, segment);
        try {
            await fs.promises.mkdir(current);
        }
        catch (e) {
            if (e.code !== 'EEXIST')
                throw e;
        }
        const st = await fs.promises.lstat(current);
        if (st.isSymbolicLink() || !st.isDirectory()) {
            throw err('UNSAFE_DIRECTORY', '解压路径包含链接或非目录条目：' + current);
        }
        const real = await fs.promises.realpath(current);
        const remaining = path.relative(realRoot, real);
        if (path.isAbsolute(remaining) || remaining === '..' || remaining.startsWith('..' + path.sep)) {
            throw err('ESCAPE', '解压路径超出目标目录：' + current);
        }
    }
    return current;
}
/* 与 ensureDirectoryInside 相同的安全语义，但**记录本次新建的目录**。
 *
 * 【为什么需要它】zip:extract 的失败回滚原来只删已写的文件，`dirFor` 建的
 * 目录留在原地 —— 压缩包中途 CRC 错时，用户目标目录里多出一串空目录。
 * 「新建」的判据必须在这里拿：mkdir 抛 EEXIST 说明目录**本来就有**（不能删），
 * mkdir 成功才是本次新建的（可以回滚删）。 */
async function ensureDirectoryInsideTracked(root, rel, createdOut) {
    const target = resolveInside(root, rel);
    const rootExisted = fs.existsSync(root);
    await fs.promises.mkdir(root, { recursive: true });
    if (!rootExisted && Array.isArray(createdOut))
        createdOut.push(path.resolve(root));
    const realRoot = await fs.promises.realpath(root);
    const relative = path.relative(path.resolve(root), target);
    const segments = relative.split(path.sep).filter(Boolean);
    /* 【candidate 按「segments 前缀」拼接，不用 indexOf 定位】
     * 第一版用 segments.indexOf(segment) 找当前位置 —— 同名段（a/a/c）会
     * 永远命中第一个，拼出来的 candidate 是错的。按前缀切片天然对齐。 */
    let current = realRoot;
    for (let i = 0; i < segments.length; i++) {
        current = path.join(current, segments[i]);
        let freshlyMade = false;
        try {
            await fs.promises.mkdir(current);
            freshlyMade = true;
        }
        catch (e) {
            if (e.code !== 'EEXIST')
                throw e;
        }
        if (freshlyMade && Array.isArray(createdOut)) {
            createdOut.push(path.resolve(root, ...segments.slice(0, i + 1)));
        }
        const st = await fs.promises.lstat(current);
        if (st.isSymbolicLink() || !st.isDirectory()) {
            throw err('UNSAFE_DIRECTORY', '解压路径包含链接或非目录条目：' + current);
        }
        const real = await fs.promises.realpath(current);
        const remaining = path.relative(realRoot, real);
        if (path.isAbsolute(remaining) || remaining === '..' || remaining.startsWith('..' + path.sep)) {
            throw err('ESCAPE', '解压路径超出目标目录：' + current);
        }
    }
    return current;
}
/* 判断路径是否落在系统关键目录里（含其直接子目录）。
 * 用于阻止「递归删除 C:\Users」这类灾难性操作。
 *
 * 关键：Windows 会静默去掉路径段尾部的点和空格，
 *   C:\Windows.   实际等于 C:\Windows
 *   C:\Windows    末尾空格同样被吃掉
 * 如果不做归一化，用户/攻击者只要给关键目录加个尾点就能绕过闸门。
 * 所以比较前必须把每个路径段都做一次「去尾点尾空格」归一化。 */
function normalizeForCompare(abs) {
    /* 【先剥掉 Windows 命名空间前缀 `\\?\` / `\\.\`】
     * `\\?\C:\Windows\System32\config\SAM` 这种扩展长度写法在 realpath 失败
     * （普通用户读不了 config）时，resolveReal 退回原路径，归一后得到
     * `\\?\c:\windows\...`，与 `c:\windows\...` 永远对不上 —— 于是
     * checkDeletable 返回 null（放行）。前缀本身不改变目标，先剥掉。 */
    const stripped = String(abs).replace(/^[\\/]{2}[?.][\\/]/, '');
    const parts = stripped.split(/[\\/]+/);
    const cleaned = parts.map((s) => s.replace(/[. ]+$/, ''));
    return cleaned.join('\\').toLowerCase().replace(/\\+$/, '');
}
/* 把「已存在」的路径解析成真实物理路径，用于安全判定。
 *
 * 【为什么必须解析】纯字符串判定会被 junction / symlink 绕过：
 * 在普通目录下建一个指向 C:\\Windows\\System32 的目录 junction，
 * 它的字符串路径是 `D:\xxx\link` 这种「看起来无害」的形式，
 * isCriticalPath 判不出来，但递归删除会顺着链接删进系统目录。
 *
 * 规则：
 *   - 路径存在 → fs.realpathSync.native() 拿真实路径；
 *   - 路径不存在（还没创建的输出）→ 「父目录 realpath + 自身名字」，因为父目录也可能是链接；
 *   - realpath 失败（权限/被占用）→ 退回原绝对路径（调用方还有别的闸门兜底）。 */
function resolveReal(p) {
    let abs;
    try {
        abs = path.resolve(String(p || ''));
    }
    catch (e) {
        return String(p || '');
    }
    /* 逐级向上找「存在的祖先」再 realpath，再把未创建的后缀拼回去。
     * 只试一层父目录不够：`<junction>\newsub\file` 的父目录也还不存在，
     * 会退回未解析的 junction 路径，让后面的关键目录判定全部漏判。 */
    let cur = abs;
    const tail = [];
    for (let i = 0; i < 128; i++) {
        try {
            const real = fs.realpathSync.native(cur);
            return tail.length ? path.join(real, ...tail.slice().reverse()) : real;
        }
        catch (e) { /* 当前这层不存在/不可读，继续找父级 */ }
        const parent = path.dirname(cur);
        if (parent === cur)
            break;
        tail.push(path.basename(cur));
        cur = parent;
    }
    return abs;
}
/* 判定前的统一归一：真实路径 + 尾点/尾空格归一，两者都要做。
 *   - realpath 解决 junction/symlink 绕行
 *   - normalizeForCompare 解决 Windows 把 `C:\\Windows. ` 当 `C:\\Windows` */
function canonical(p) {
    return normalizeForCompare(resolveReal(p));
}
function isCriticalPath(p) {
    let lower;
    try {
        lower = canonical(p);
    }
    catch (e) {
        return false;
    }
    if (!lower)
        return false;
    for (const d of exports.CRITICAL_DIRS) {
        const dl = normalizeForCompare(d);
        if (lower === dl)
            return true; // 正好是关键目录
        // 直接子目录也算危险（如 C:\Users\某用户、C:\Windows\System32）
        if (lower.startsWith(dl + '\\') && lower.slice(dl.length + 1).indexOf('\\') === -1)
            return true;
    }
    return false;
}
/* ================= 改权限 / 搬家专用的保护判定 =================
 *
 * 【为什么不能直接复用 isCriticalPath】
 * isCriticalPath 的规则是「关键目录本身 + 直接子目录」，而 criticalDirs()
 * 里含用户家目录（C:\Users\<用户名>）和 C:\Users。于是：
 *   isCriticalPath('C:\Users\<用户名>\Documents') === true
 * 结果 acl:repair 拒绝用户修自己 Documents 的权限，dir:move 拒绝
 * 「把 Documents 搬到 D 盘」这种完全正常的操作。
 *
 * 【这里的边界】
 * 拦：C:\Windows、C:\Program Files、C:\Program Files (x86)、C:\ProgramData；
 *     盘符根（C:\ 这类）；其他用户的家目录；C:\Users 本身；自己家目录本身。
 * 不拦：自己家目录下的 Documents / Desktop / Downloads / 任意子目录。 */
function volumeRootProtected(p) {
    try {
        const raw = resolveReal(p);
        const root = path.parse(raw).root;
        if (root && normalizeForCompare(raw) === normalizeForCompare(root)) {
            return { protected: true, kind: 'VOLUME_ROOT', reason: '这是盘符根目录（' + root + '），不能整盘操作' };
        }
    }
    catch (e) { /* 解析失败交给后面的规则 */ }
    return null;
}
function modifySystemDirs() {
    const sysDirs = [];
    const sysRoot = process.env.SystemRoot || process.env.windir;
    if (sysRoot)
        sysDirs.push(path.resolve(sysRoot));
    for (const envKey of ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData', 'ALLUSERSPROFILE']) {
        const v = process.env[envKey];
        if (v && path.isAbsolute(v))
            sysDirs.push(path.resolve(v));
    }
    if (!sysDirs.length)
        sysDirs.push('C:\\Windows', 'C:\\Program Files', 'C:\\ProgramData');
    for (const vol of existingVolumes()) {
        for (const n of ['Windows', 'Program Files', 'Program Files (x86)', 'ProgramData',
            '$Recycle.Bin', 'System Volume Information']) {
            sysDirs.push(path.resolve(vol + n));
        }
    }
    /* Boot / Recovery 只固定在系统卷，其它盘的同名目录不硬套（见 collectVolumeFixedDirs）。 */
    for (const d of criticalDirs()) {
        const base = normalizeForCompare(d).split('\\').pop();
        if (base === 'boot' || base === 'recovery')
            sysDirs.push(d);
    }
    return sysDirs;
}
function systemModifyProtected(abs) {
    for (const d of modifySystemDirs()) {
        const dl = normalizeForCompare(d);
        if (!dl)
            continue;
        if (abs === dl || abs.indexOf(dl + '\\') === 0) {
            return { protected: true, kind: 'SYSTEM', reason: '这里属于系统目录（' + d + '），权限修复与目录搬家都不该指向它' };
        }
    }
    return null;
}
function userModifyProtected(abs) {
    let usersRoot = '';
    let myHome = '';
    try {
        const home = os && os.homedir ? os.homedir() : '';
        if (home && path.isAbsolute(home)) {
            myHome = normalizeForCompare(path.resolve(home));
            const up = path.dirname(path.resolve(home));
            if (up && path.dirname(up) === path.parse(up).root)
                usersRoot = normalizeForCompare(up);
        }
    }
    catch (e) { /* 取不到家目录时忽略 */ }
    if (!usersRoot || (abs !== usersRoot && abs.indexOf(usersRoot + '\\') !== 0))
        return null;
    if (myHome && abs === myHome) {
        return { protected: true, kind: 'OWN_HOME', reason: '这是你自己的用户目录本身，修改它的权限会波及下面所有文件；请选中具体的文件或子文件夹' };
    }
    if (myHome && abs.indexOf(myHome + '\\') === 0)
        return { protected: false };
    return { protected: true, kind: 'OTHER_HOME', reason: '这属于另一个用户的目录，不应该修改它的权限' };
}
function isProtectedForModify(p) {
    const rawModify = String(p == null ? '' : p).trim();
    if (isDriveRelativePath(rawModify)) {
        return {
            protected: true,
            kind: 'DRIVE_RELATIVE',
            reason: '这是盘符相对写法（`' + rawModify + '` 指当前目录）。如果要操作整盘，请写 ' + rawModify.charAt(0) + ':\\ 并确认自己知道后果',
        };
    }
    let abs;
    try {
        abs = canonical(p);
    }
    catch (e) {
        return { protected: false };
    }
    if (!abs)
        return { protected: false };
    const rootHit = volumeRootProtected(p);
    if (rootHit)
        return rootHit;
    const sysHit = systemModifyProtected(abs);
    if (sysHit)
        return sysHit;
    return userModifyProtected(abs) || { protected: false };
}
/* 输出目录 / 新建目录专用闸门。
 * 与 isCriticalPath 的区别：isCriticalPath 为了保护删除，把家目录直接子目录
 * （Desktop / Documents / Downloads）也算危险；但把它们选作输出目录是完全正常的用法。
 * 这里在 isProtectedForModify 的基础上补上系统关键目录（Boot、$Recycle.Bin 等），
 * 同时放行自己家目录下的后代目录。 */
function isProtectedOutputDir(p) {
    const hit = isProtectedForModify(p);
    if (hit.protected)
        return hit;
    if (isCriticalPath(p)) {
        /* 自己家目录下的 Desktop / Documents / Downloads 作为输出目录是正常用法，
         * 但关键目录本身（家目录、Users、系统目录、卷根）仍由 isProtectedForModify 拦住。 */
        let canon = '';
        try {
            canon = canonical(p);
        }
        catch (e) {
            canon = '';
        }
        const b = usersBoundary();
        if (canon && b.myHome && canon.indexOf(b.myHome + '\\') === 0)
            return { protected: false };
        return {
            protected: true,
            kind: 'CRITICAL_DIR',
            reason: '这是系统关键目录，不能作为输出或创建目录的位置：' + String(p),
        };
    }
    return { protected: false };
}
/* 覆盖场景比删除更严：往系统目录里写一个坏文件可能让系统起不来
 * （比如覆盖 C:\Windows\System32\drivers\etc\hosts 会毁掉全机 DNS）。
 *
 * 但也不能拦太狠：C:\Users\<用户名>\Desktop\xxx 是用户最常见的写入位置，
 * 把它拦掉等于功能不可用。
 * 所以覆盖检查保护：
 *   - 关键目录**本身**（作为文件路径写入）
 *   - 盘符根
 *   - Windows / Program Files / ProgramData 的**所有层级**
 * 而 Users 只保护「本身 + 一层」（用户目录本身不能被当成文件覆盖，
 * 但用户目录下的 Documents/Desktop 正常可写）。 */
function isCriticalForOverwrite(p) {
    let lower;
    try {
        lower = canonical(p);
    }
    catch (e) {
        return false;
    }
    if (!lower)
        return false;
    /* 深层保护：Windows / Program Files / ProgramData（任意层级的任意盘符）
     * 【必须复用 isCriticalDeep】它内部既查 criticalDirs()（环境变量给的
     * 那套），也逐个在线盘符拼四个固定名补一遍 —— 后者正是为了
     * 「系统装在 C、另有一套 Windows 在 D」的情形。 */
    if (isCriticalDeep(lower))
        return true;
    /* 关键目录本身一律保护；Users 额外保护一层用户目录；
     * 自己家目录只保护家目录本身，其下的 Desktop / Documents / Downloads / 文件正常可写。 */
    let home = '';
    try {
        home = normalizeForCompare(path.resolve(os.homedir()));
    }
    catch (e) {
        home = '';
    }
    for (const d of criticalDirs()) {
        const dl = normalizeForCompare(d);
        if (!dl)
            continue;
        if (lower === dl)
            return true;
        if (home && dl === home)
            continue;
        const base = dl.slice(dl.lastIndexOf('\\') + 1);
        if (/^users$/i.test(base)) {
            if (lower.startsWith(dl + '\\') && lower.slice(dl.length + 1).indexOf('\\') === -1)
                return true;
            continue;
        }
        if (lower.startsWith(dl + '\\'))
            return true;
    }
    return false;
}
/* 系统目录「深层」判定：Windows / Program Files / ProgramData 的任意层级。
 *
 * 【与 isCriticalPath 的区别】
 * isCriticalPath 只保护「关键目录本身 + 一层」，这对**浏览性**的场景够用
 * （不能让用户在桌面上正常删除被拦），但对**递归删除**完全不够：
 *   C:\Windows\System32\drivers          第二层，isCriticalPath 判 false
 *   C:\Windows\System32\config\SAM       第三层
 * 递归删掉 drivers 目录，系统直接起不来；删掉 SAM，本机账号全部失效。
 * Users 例外：仍然只按「本身 + 一层」，因为用户会在自己家目录下正常删东西。 */
function isCriticalDeep(abs) {
    let lower;
    try {
        lower = canonical(abs);
    }
    catch (e) {
        return false;
    }
    if (!lower)
        return false;
    const deepNames = ['windows', 'program files', 'program files (x86)', 'programdata'];
    for (const d of criticalDirs()) {
        const dl = normalizeForCompare(d);
        const base = dl.slice(dl.lastIndexOf('\\') + 1);
        if (!deepNames.includes(base))
            continue;
        if (lower === dl || lower.startsWith(dl + '\\'))
            return true;
    }
    /* 其它盘上的同名系统目录（系统装在 C、另有一套 Windows 在 D） */
    for (const vol of existingVolumes()) {
        for (const n of deepNames) {
            const dl = normalizeForCompare(path.join(vol, n));
            if (lower === dl || lower.startsWith(dl + '\\'))
                return true;
        }
    }
    return false;
}
/* 路径参数的统一类型闸门 —— checkDeletable 与 checkOverwritable 共用。
 *
 * 【为什么必须是助手而不是各写一遍】两个函数原本各有一套校验：
 * checkDeletable 因真实事故改成了严格拒绝，checkOverwritable 却还是
 * `String(p || '')`。同一模块里两个「闸门」对同一种垃圾输入的结论相反，
 * 早晚会有人在错误的那一侧写新调用方。抽出来一处维护。 */
function stringPathOrError(p) {
    /* 【非字符串一律拒绝，不做 String() 降级】
     * 原写法 `String(p || '')` 有两个问题：
     *   1) 对象会被悄悄变成 "[object Object]" —— 它既不是盘符根、不是关键目录、
     *      也不是家目录，于是这个"闸门"对它返回 null（放行）。
     *      真实事故：渲染层把 { path, depth } 对象数组传给 fs:delete-empty，
     *      闸门形同虚设，最后 fsp.rmdir 抛 ERR_INVALID_ARG_TYPE 才失败。
     *   2) 数字、null、undefined 之类也会被静默转成看起来像样的字符串。
     * 闸门的职责是「看不懂就拒绝」，不是「尽量猜」。所以先把类型挡住。 */
    if (typeof p !== 'string') {
        /* typeof null 也是 'object'，直接显示会让人以为传了个对象 —— 单独点名。 */
        const kind = p === null ? 'null' : (typeof p);
        let shown;
        try {
            shown = (typeof p === 'object' && p !== null) ? JSON.stringify(p) : String(p);
        }
        catch (e) {
            shown = String(p);
        }
        return { error: { code: 'BAD_ARG', reason: '路径必须是字符串（收到 ' + kind + '：' + shown + '）' } };
    }
    const s = p.trim();
    if (!s)
        return { error: { code: 'EMPTY_PATH', reason: '路径为空' } };
    return { value: s };
}
/* 用户目录边界：usersRoot（C:\Users）与当前用户家目录。
 * 用于「别人的家目录要拦、自己的家目录放行」这类判定 —— 删除与覆盖都要用。
 * 只有在「家目录的上一级正好是卷根」时才认（域漫游家目录在别处时不硬套）。 */
function usersBoundary() {
    try {
        const home = os.homedir();
        if (!home || !path.isAbsolute(home))
            return { usersRoot: '', myHome: '' };
        const myHome = normalizeForCompare(path.resolve(home));
        const up = path.dirname(path.resolve(home));
        const usersRoot = (up && path.dirname(up) === path.parse(up).root) ? normalizeForCompare(up) : '';
        return { usersRoot, myHome };
    }
    catch (e) {
        return { usersRoot: '', myHome: '' };
    }
}
/* lower 是否落在「另一个用户的家目录」深处（不含 C:\Users 本身，也不含自己家目录）。
 *
 * 【为什么必须补这一条】isCriticalPath / isCriticalForOverwrite 对 Users 只保护
 * 「本身 + 一层」，理由是用户要在自己的 Documents/Desktop 里正常删东西。
 * 但这条豁免被一并套到了**别人的家目录**上：
 *   C:\Users\Alice\Documents      → 不是关键目录、不是一层 → 放行
 *   C:\Users\Alice\Documents\x    → 同上
 * 于是共享电脑上（或管理员开着「文件删除」时）可以递归删掉另一个用户的文档。
 * 自己的目录必须放行，别人的必须拦，判据只能落在「在谁的 home 下」。 */
function inOtherUserHome(lower, b) {
    if (!b || !b.usersRoot || !b.myHome)
        return false;
    if (lower.indexOf(b.usersRoot + '\\') !== 0)
        return false;
    return lower.indexOf(b.myHome + '\\') !== 0;
}
/* 递归删除前的闸门。返回 null 表示放行，否则返回拒绝原因。 */
function checkDeletable(p, recursive) {
    const t = stringPathOrError(p);
    if (t.error)
        return t.error;
    const s = t.value;
    /* 【盘符相对写法必须单独拒绝】`D:`（不带反斜杠）在 Windows 上指
     * 「D 盘的当前目录」，而 path.resolve('D:') 在本进程里 = 应用自己的工作目录。
     * 于是用户手输 `D:` 本意是「D 盘」，实际会被当成 cwd 递归删除。
     * 这种写法有歧义，判据只认明确的 `D:\`。 */
    if (isDriveRelativePath(s)) {
        return { code: 'DRIVE_RELATIVE', reason: '盘符相对路径有歧义（如 C:foo 指 C 盘当前目录），请写成 ' + s.charAt(0) + ':\\...' };
    }
    let abs;
    try {
        abs = path.resolve(s);
    }
    catch (e) {
        return { code: 'BAD_PATH', reason: '路径无效' };
    }
    const root = path.parse(abs).root;
    if (abs === root)
        return { code: 'ROOT', reason: '拒绝删除磁盘根目录：' + abs };
    if (isCriticalPath(abs))
        return { code: 'CRITICAL', reason: '拒绝操作系统关键目录：' + abs };
    /* 【系统目录内的路径：递归与非递归一样不许删】
     * 这个判断原来被 `if (recursive && …)` 限定，只在递归删除时生效，
     * 非递归删单个文件全部放行 —— hosts / SAM 这类文件在管理员 + 已开
     * 「文件删除」时能被真删。isCriticalDeep 只覆盖 Windows / Program Files /
     * ProgramData 这几个系统目录，**不含 Users**，用户家目录里的删除不受影响。 */
    if (isCriticalDeep(abs)) {
        return {
            code: 'CRITICAL_DEEP',
            reason: (recursive ? '拒绝递归删除' : '拒绝删除') + '系统目录内的路径：' + abs,
        };
    }
    /* 【另一个用户的目录：任意层级都不许删】
     * 见 inOtherUserHome 的注释：Users 的「只保护一层」豁免不能延伸到别人的文档。 */
    let canon;
    try {
        canon = canonical(abs);
    }
    catch (e) {
        canon = normalizeForCompare(abs);
    }
    const ub = usersBoundary();
    if (inOtherUserHome(canon, ub)) {
        return { code: 'OTHER_HOME', reason: '拒绝删除另一个用户目录里的内容：' + abs };
    }
    // 用户的家目录本身也不该被整体删掉（同样要归一化，防尾点/链接绕过）
    try {
        const home = normalizeForCompare(path.resolve(os.homedir()));
        if (canon === home)
            return { code: 'HOME', reason: '拒绝删除用户主目录：' + abs };
    }
    catch (e) { /* 取不到家目录时跳过这一条 */ }
    return null;
}
/* 覆盖已有文件前的闸门。 */
function checkOverwritable(p) {
    /* 【与 checkDeletable 同一套类型闸门】
     * 这个函数原来写的是 `String(p || '')`，于是 `{}`、`123` 之类会被
     * 静默转成 "[object Object]" / "123"，既不像关键目录，也非空串 →
     * 闸门返回 null（放行）。而兄弟函数 checkDeletable 早已因为
     * 「{path,depth} 对象被降级成 [object Object]」的真实事故改成严格拒绝。
     * 纵深防御要一致。 */
    const t = stringPathOrError(p);
    if (t.error)
        return t.error;
    const s = t.value;
    /* 同 checkDeletable：`D:` 是盘符相对写法，resolve 之后会变成 cwd，
     * 与用户「D 盘根目录」的意图不符，直接判非法。 */
    if (isDriveRelativePath(s)) {
        return { code: 'DRIVE_RELATIVE', reason: '盘符相对路径有歧义（如 C:foo 指 C 盘当前目录），请写成 ' + s.charAt(0) + ':\\...' };
    }
    let abs;
    try {
        abs = path.resolve(s);
    }
    catch (e) {
        return { code: 'BAD_PATH', reason: '路径无效' };
    }
    /* 盘符根不能当成「文件」来覆盖。isCriticalForOverwrite 只覆盖
     * Windows/Program Files/ProgramData 的深层，不含卷根本身。 */
    const volRoot = path.parse(abs).root;
    if (volRoot && abs === volRoot) {
        return { code: 'ROOT', reason: '拒绝把盘符根目录当作文件覆盖：' + abs };
    }
    if (isCriticalForOverwrite(abs))
        return { code: 'CRITICAL', reason: '拒绝覆盖系统关键目录内的文件：' + abs };
    /* 另一个用户的目录：任意层级都不许覆盖（同 checkDeletable 的理由）。
     * 自己家目录下的 Documents/Desktop 不受影响 —— 那是 inOtherUserHome 的排除项。 */
    let canon;
    try {
        canon = canonical(abs);
    }
    catch (e) {
        canon = normalizeForCompare(abs);
    }
    if (inOtherUserHome(canon, usersBoundary())) {
        return { code: 'OTHER_HOME', reason: '拒绝覆盖另一个用户目录里的文件：' + abs };
    }
    return null;
}
