# main.js 已搬出域的设计说明（历史存档）

这些说明描述的函数已搬到 `ipc/dir-acl-links.js` 等模块，保留在此供追溯；main.js 不再保留整段死注释。

/* ================= 已搬出的域（历史文档区） =================
 * 「文件占用解锁 / 链接体检与清理 / 目录搬家 / 权限修复与取得所有权」四个域的实现
 * 都在 ipc/dir-acl-links.js（见那边的文件头）。下面这一段是**搬出时没跟过去的
 * JSDoc 与设计说明** —— 它们描述的函数在本文件里已经不存在了。
 *
 * 【为什么先留着，而不是直接删掉】
 * 这些说明记的是「为什么这么写」的取舍（例如为什么重建链接不能一律用 junction、
 * 为什么比较路径不能直接比字符串），ipc/dir-acl-links.js 里的行内注释只保留了
 * 结论。把它们原地删掉等于把这些取舍一起删掉；要彻底清理，应该把它们逐条搬到
 * 对应函数上方（注意有几个函数搬过去时改了名：copyTreeSkippingLinks →
 * copyTreeExcludingLinks、absLinkTarget → linkTargetAbs、isInsideRoot → isInsideTree）。
 *
 * 【读代码时注意】这一段里**没有任何可执行代码**，别在这里找 handler。
 * 下面唯一活着的是 shortErr（其它域通过 deps 注入复用它）。 */

/* 【为什么必须每次重新 Add-Type】
 * ps() 每次都会启动一个**新的 powershell.exe 进程**，Add-Type 定义的
 * 类型只存在于那一个进程里，进程退出就没了。
 * 早期这里用一个进程内布尔标志做「已编译就跳过 Add-Type」的缓存，
 * 结果第二次调用必然报「找不到类型 [HeheFiles.Util]」——
 * 缓存的是「本 Node 进程编译过」，而真正需要类型的 PowerShell 进程早换了。
 *
 * 代价是每次多 0.4~1.2 秒的编译时间。这个代价值得付：
 * 想省掉它就得维持一个常驻 PowerShell runspace 或落盘一个 C# 程序集，
 * 两者都会引入生命周期管理与清理问题，为一个只读查询不值得。
 * 后人不要把它改回缓存 —— 改了就是必现的功能失效。
 */



/* 一次查多个文件时，也要能查「目录里所有被占用的文件」——
 * 删目录删不掉时最有用。这里只扫一层，避免大目录卡死。 */

/* 批量 PowerShell 查询的分块大小。
 *
 * 【为什么必须分块】把几百个路径拼成一个数组字面量一次传进去会撞上
 * Windows 命令行上限（约 32767 字符），Node 直接抛 spawn ENAMETOOLONG，
 * PowerShell 根本没启动。实测：单路径 91 字符时，500 个就超限。
 * 每块 60 个路径：即便单个路径 200 字符也只占 1.2 万字符，留足余量。
 *
 * 【位置说明】这个常量最早定义在文件靠后处，而 link:scan / linkNatures /
 * rmQueryLockers 都在它之前就用到它。虽然 handler 是启动后才调用的（那时
 * const 早已初始化），但依赖「声明顺序」的代码一旦被提到模块顶层就会 TDZ 崩，
 * 所以现在统一放在文件靠前的公共常量区（见前面 PS_PATH_BATCH 的定义）。 */

/**
 * 把错误压成一句人话。
 * Node 的 spawn 失败会把**整条命令行**塞进 message（几千字符），
 * 直接显示在界面上等于没给信息。这里保留错误码 + 前一段文字。
 *
 * @param {Error & {code?: string}} err  Node 的系统错误都带 code（ENOENT / EPERM …）
 * @returns {string}
 */
function shortErr(err) {
  const code = String((err && err.code) || '').trim();
  const msg = String((err && err.message) || err || '').replace(/\s+/g, ' ').trim();
  const head = msg.length > 100 ? msg.slice(0, 100) + '…' : msg;
  return code && msg.indexOf(code) === -1 ? code + ' ' + head : head;
}

/* ================= IPC: 链接体检与清理（reparse point） =================
 * 只读为主：枚举 reparse point、逐个判定，僵尸链接可批量清理，
 * 其余类型只提示不动手。
 *
 * 【清理的硬约束】删链接必须用 links.removeLinkOnly()，
 * 它内部复核「这确实是链接本身」并拒绝任何解析后的目标路径。
 * 实测：对 realpath 结果做 recursive 删除会删光真实数据（连 junction 也没了）。
 * 所以本模块**不允许**自己写 fs.rm —— 所有删除都经那一层。
 */

/* 遍历目录树，收集所有 reparse point。不进入链接目标（避免把目标里的
 * 链接也算进来、也避免环导致的死循环）。 */



/* 把链接集合转成「相对源根的 posix 相对路径」映射，便于目标侧重建。 */

/* 判断某个路径是否落在「被排除的链接」列表里。
 * 用规范化后的相对路径做精确比较，避免前缀误伤
 * （/a/link 不应把 /a/link2 也算进去）。 */

/**
 * 复制目录树，但**跳过**给定的链接路径（不跟随、不重建）。
 *
 * 为什么不用 fs.cp：它没有 exclude 参数，且遇到 reparse point 会尝试
 * symlink() 而失败（见调用处的实测）。这里自己 walk：
 *   - 目录：mkdir + 递归
 *   - 普通文件：copyFile
 *   - 链接：完全跳过（交给 restoreLinksIntoTarget 重建）
 *
 * @param {string} srcAbs
 * @param {string} dstAbs
 * @param {string[]} linkList 源侧链接的绝对路径
 * @returns {Promise<{files:number, dirs:number, skippedDisappeared:number, disappeared:string[]}>}
 */

/**
 * 在目标侧按相对路径重建源目录树里的链接。
 *
 * 【按链接的性质重建，不能一律用 junction】
 * 目录链接用 'junction'：Windows 上创建 junction **不需要**
 * SeCreateSymbolicLinkPrivilege（这正是它能在非管理员下工作的原因）。
 * 文件链接必须用符号链接：junction 只能指向目录，把文件链接重建为 junction
 * 会得到一个打不开的坏链接，而创建本身**不报错** —— 搬家说成功、
 * 用户却发现那个链接成了死链。这类失败现在就如实报出来（走 failed 中止流程）。
 *
 * 目标解析不到（例如指向另一个盘、该盘现在不在）时：目录链接仍能建出来
 * （Windows 允许悬空 junction），文件链接则要特权、失败即上报。
 *
 * @param {string} srcAbs
 * @param {string} dstAbs
 * @param {string[]} linkList
 * @param {Map<string,string>} [natures] linkNatures 的结果（缺省时当场判定）
 * @returns {Promise<{created:number, failed:Array, fileLinks:number}>}
 */

/**
 * 链接声明的目标，绝对化。
 *
 * 【相对目标必须按链接所在目录解析】path.resolve(target) 是按**当前工作目录**
 * 解析的 —— 对一个目标写成相对路径的符号链接，算出来的位置和它真正的指向
 * 可以完全无关（进程 cwd 是什么就是什么）。这里显式用链接所在目录。
 *
 * @param {string} linkPath 链接自身路径
 * @returns {string} 绝对目标路径
 */

/**
 * 供比较用的路径归一：把 8.3 短名、subst 虚拟盘、经由符号链接父目录写出的
 * 路径都解析成同一种字面量，再比较。
 *
 * 【为什么不能直接比字符串】fs.readlinkSync 返回的是链接**声明的原始字符串**。
 * 它可能是：
 *   - 8.3 短名：C:\...\VERYLO~1\sub（实测本机 Temp 下必然出现）
 *   - subst 出来的虚拟盘：X:\sub
 *   - 经由符号链接父目录写出的路径
 * 这些写法都不是源目录字面量的「扩展」，path.relative 判不出来 ——
 * 于是「目标在源树内部」的链接被照抄，源改名后变成死链。
 * 实测：源 C:\...\VeryLongSourceDirectoryName，用短名建的 junction
 * readlink 返回 ...\VERYLO~1\sub，纯字符串比较判成 false。
 *
 * 解析失败（悬空链接、无权限）时退回 path.resolve —— 保持原来的字面比较行为，
 * 不能因为解析不了就把「悬空内链」漏判掉。
 *
 * @param {string} p
 * @returns {string} 归一后的绝对路径
 */

/**
 * 目标是否落在源目录树内部（含源目录自身）。
 * 两侧都先过 normalizeForComparePath，再交给 path.relative 判前缀关系
 * （Windows 上大小写不敏感，且不会被「同前缀」骗过：C:\a\b 与
 *  C:\a\bc 是两回事）。
 *
 * @param {string} absPath
 * @param {string} rootAbs
 * @returns {boolean}
 */

/* 收集「可以安全注册给 Restart Manager」的探测路径。
 *
 * 【为什么只收普通文件】实测二分：注册普通文件 -> 正常返回占用进程；
 * 注册目录（哪怕只是父目录）-> ERR list 5；注册 junction/符号链接 -> ERR list 5；
 * 混合注册 -> 整批 ERR 5。
 * 这类条目会让**整个查询**失败，而不是「这一项没查到」。
 * 用 readdir 的 withFileTypes 判断，不额外 stat，也不跟随链接。
 *
 * @param {string} dir 源目录
 * @returns {Promise<{files:string[], error:string|null}>}
 */

/**
 * 判断一个链接指向的是**目录还是文件**（dir / file / unknown）。
 *
 * 【为什么必须区分】重建时一律用 junction 是错的：junction 只能指向目录，
 * 把一个「文件符号链接」重建为 junction，得到的是一个打不开的坏链接，
 * 而创建本身不报错 —— 搬家显示成功、用户却发现某个链接变成了死链。
 * 判据用 statSync（跟随链接）拿到目标类型；目标不在（悬空链接）或没权限时
 * 返回 unknown，由调用方再用 PowerShell 的 Attributes 兜底（见 linkNatures）。
 *
 * @param {string} p 链接自身路径
 * @returns {'dir'|'file'|'unknown'}
 */

/**
 * 批量判定链接性质。先走 statSync 这条零成本的路，剩下的（悬空/无权限）
 * 用**一次** Get-Item 批量取 Attributes —— 即使目标不存在，
 * reparse point 自身带的 FILE_ATTRIBUTE_DIRECTORY 仍能告诉我们它是目录链接。
 *
 * @param {string[]} list 链接绝对路径
 * @returns {Promise<Map<string,string>>} 小写路径 → 'dir' | 'file'
 */

/* ================= IPC: 目录搬家（建链接替身） =================
 * 高危能力（dir-move），默认关闭。流程见 lib/dir-move.js 顶部注释。
 * 每一步都通过 job:progress 回报，界面上逐步显示而不是一个转圈。
 */

/* 【为什么需要一个模块级单飞标志】
 * 渲染层的 state.running 只在**当前页面实例**里有效：用户离开工具页再回来，
 * 会拿到全新的 state（running=false），于是能对同一对路径再发起一次搬家，
 * 与主进程里仍在跑的那次重叠 —— cp 与 rename 交叉，结果不可预测。
 * 所以互斥必须放在主进程。
 *
 * 不用 jobs map 的 cancel 机制：这条流程不支持中途取消（复制/改名/建链接
 * 做到一半被 cancel 会留下危险中间态），所以这里只拒绝、不取消。 */

/* 实际执行搬家。**严格按 dir-move.js 的状态机走**，每一步失败都按
 * rollbackPlan 给的 actions 回退，不许临时发挥。
 *
 * 回报方式：通过 job:stream 逐条推送进度（界面上逐步显示，而不是转圈）。
 * 任何一步失败都会：① 执行回退 ② 把「数据现在在哪」如实告诉用户。 */

/* 搬家的实际流程。拆成独立函数，让上面的单飞包装保持简洁：
 * 置位/复位与业务逻辑分开，避免以后有人在流程里 return 时忘了复位。 */

/* 把 .bak 改回原名；成功与否都要如实回报。 */
/* ================= IPC: 权限修复与取得所有权 =================
 * 「文件删不掉」的另一半原因（另一半是占用，见 file:who-locks）。
 *
 * 【分寸】只处理用户**显式选中的那一个**路径：
 *   - 不枚举、不全盘扫描、不批量套用（这是刻意的，见 lib/acl-repair.js 注释）；
 *   - 执行前必须把「会影响多少子项」算出来，界面上大字提示；
 *   - 递归必须是用户自己勾的，不默认递归。
 *
 * 复用 path-guard：它本来就是所有删除的必经闸门。它拒绝时，
 * 除了报「拒绝操作」，还把「可以提权修复」作为可选下一步递出去
 * （系统关键目录除外 —— 那些不该引导用户去改权限）。
 */

/* 是否以管理员身份运行。用 PowerShell 查 WindowsPrincipal，比 fs 探测可靠。
 *
 * 【返回三态：true / false / null（未知）】
 * 原实现 catch 里写死 `_isAdminCache = false`，而 _isAdminCache 是模块级变量、
 * 永不失效 —— 首次调用时 PowerShell 只要出一次瞬时问题（超时、被杀软拦、
 * 组策略覆盖了 ExecutionPolicy），这个进程余下的整个生命周期都认定
 * 「不是管理员」，于是 acl:repair 一直报「修复权限需要管理员权限」，
 * 直到用户重启应用。用户明明是管理员却被告知不是，没有任何办法自证。
 *
 * 这与本文件反复强调的原则（读不到就说读不到，不要编造）正好相反。
 * 现在：只有**真的拿到了明确的 '0'/'1'** 才缓存；查询失败返回 null 且不缓存，
 * 下次调用会重新尝试。调用方把 null 当作「未知」处理（不要当成 false 去拦人）。 */

/* 读当前所有者与 ACL 摘要。读不到就如实返回 null，不编造。
 *
 * 【为什么先取当前用户名，再解析 icacls】
 * parseIcacls 的第二个参数 userName 决定每条 ACE 的 mine 归属，而
 * hasFull 的语义是「当前用户自己有没有完全控制」（见 lib/acl-repair.js 里
 * 那段说明）。早期这里把取用户名的 ps 放在解析**之后**，解析时 userName
 * 恒为 undefined —— 于是 hasFull 恒 false，两条判据连带着全错：
 *   acl:diagnose 对权限正常的文件也报「缺少写入权限」；
 *   acl:repair 修完复核 gained 恒 false，界面永远说「复核没读到完全控制」。
 * 这是「结论必错」的 bug，所以顺序是硬的：先拿 me，再解析。 */




/* 把 .bak 改回原名；成功与否都要如实回报。 */

/* 逐文件校验：每个文件比大小；再抽样若干做 SHA-256。 */


/* 验证「链接可读」：真的从原路径读一遍文件，而不是只看链接存不存在。
 * 这一步能抓住「链接建立了但指向空/指向错地方」的情况。 */
/**
 * 抽验目标树里的链接是不是都能打开。
 *
 * 【为什么需要它】verifyLinkReadable 只看「原路径那个链接」，
 * 而搬家搬的是一整棵树，树里可能还嵌着别的链接。这些链接在复制阶段
 * 是跳过、在 restoreLinksIntoTarget 里重建的 —— 一旦重建时目标算错
 * （例如照抄了源侧的旧绝对路径，而源目录随后改名成 .hehe-bak），
 * 它们就会指向一个已经不存在的位置。此时流程其余步骤全都看不出问题：
 * verifyCopy 跳过链接、verifyLinkReadable 只看顶层，界面最后显示「搬家完成」。
 *
 * 调用时机必须是**源目录改名之后**（否则旧路径仍然有效，坏链看不出来）。
 *
 * 【只要求「源侧本来就可读」的那些】
 * 源侧本来就悬空的链接（目标盘没插、目标已被删）在搬家前就是坏的，
 * 搬家把它原样保留，不该因此判这次搬家失败。哪些链接源侧可读，
 * 由 restoreLinksIntoTarget 在重建时逐个探好并回传，这里直接用。
 *
 * @param {string} dstRoot 目标根目录（源已改名，这里只剩新位置）
 * @param {string[]} srcReadableLinks 源侧可读的链接（源侧路径，用来在目标侧定位与报错）
 * @returns {Promise<{ok:boolean, reason:string, sampled:number, checked:number}>}
 */


/* 打开文件、读前 n 个字节就关掉。返回实际读到的字节数（0 也算成功：
 * 空文件通过链接读得到 0 字节，这恰恰说明链接是通的）。 */

/* ================= 7z 压缩包（7za  系统 7-Zip） ================= */
/* 本域已搬到 ipc/seven-zip.js。
 */

