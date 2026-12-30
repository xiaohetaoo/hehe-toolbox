# lib/settings-panel.js 设计说明存档

> 从源文件移出的长篇块注释，保留原意便于追溯；代码行为未改变。

### 原第 2-28 行（下方代码：`(function (root) {`）

/* 设置页：六个分区 + 关于页 + 崩溃报告区（从 js/app.js 拆出）。

 * ============ 依赖怎么传的 ============
 * 分三类，每类都有明确理由：
 *
 * ① 局部状态，跟着搬 —— drawToken / focusDangerCap
 *    用 AST 核实过：设置页外没有任何代码引用它们（除了各自的声明行）。
 *    声明一起搬进来，函数体一个字都不用改。
 *
 * ② 跨域状态，同名形参 + setter —— settingsSection / currentAccent / lang
 *    它们被设置页外的地方读写（renderContent 读分区、setAccent 写主题色、
 *    applyLang 写语言）。模块内以同名形参接收，所以**读取的写法完全不用改**；
 *    只有 settingsSection 的赋值要改成调用注入的 setter。
 *    为什么不传值：绘制是异步的，快照会让防竞态令牌比对永远相等。
 *
 * ③ 不可变依赖，直接注入 —— T / Channels / state / Prefs 等 17 个
 *
 * ============ 为什么不重新生成代码 ============
 * 前 4 次尝试都用「重新拼装整个文件」的方式（重新生成解构块、JSDoc、
 * 重新缩进、包裹 UMD），每次都踩不同的坑：解构块被二次替换、
 * JSDoc 吞进注释、自声明函数与注入项撞车。而这台机器上没有
 * escodegen 之类的代码生成器 —— 手写 printer 是另一个工程。
 *
 * 这次改成「按行号切割 + 只在必须改的行上做行内替换」：
 * 函数体**原样保留**，格式与注释一个字符都不动。改动面从
 * "重新生成 900 行"缩到"替换 3 行赋值"。
 */

### 原第 29-30 行（下方代码：`(function (root) {`）

/* 【UMD 双环境导出】浏览器挂 win.SettingsPanel，Node 用 module.exports。
 * 只写 module.exports 会让浏览器报 "module is not defined" → 整页白屏。 */

### 原第 65-67 行（下方代码：`let drawToken = 0;`）

  /* 【局部状态，跟着设置页搬过来】AST 核实：设置页外无引用。
   *   drawToken      —— 防竞态令牌：先 ++token 拿号码，异步回来比对是否过期
   *   focusDangerCap —— 危险操作面板要聚焦的项 */

### 原第 72-73 行（下方代码：`let aboutCleanupLive = null;`）

  /* 「关于」分区的活动清理器：分区切换会整块重画 body，旧订阅必须先退掉；
   * 页面真正离开时再由 App.onCleanup 统一收尾。两者共用同一份最新闭包。 */

### 原第 83-84 行（下方代码：`let settingsSection = 'general';`）

  /* 【跨域状态的本地副本】它们是 getter 注入的，因为传值只是快照 ——
   * 绘制是异步的，快照会让"切了标签但内容不变"。每次绘制前先同步一次。 */

### 原第 99-103 行（下方代码：`const specifications = win.SettingsSpec;`）

    /* 【分区表在 lib/settings-spec.js】它是纯数据（id / i18n key / 图标名），
     * 零闭包依赖，所以能安全地从 app.js 抽出去。
     * 剩下的绘制逻辑（43 个依赖、7 个可变闭包状态）留在原地 ——
     * 硬拆会把"可独立修改"的收益抵消掉，反而更难维护。
     * 规格模块缺失时退回最小集合，页面不至于开天窗。 */

### 原第 111-112 行（下方代码：`cleanupAboutSection();`）

      /* 离开关于分区（或重画关于）时先退掉旧订阅；App.onCleanup 只在
       * 页面真正离开时执行，管不到设置内部的分区切换。 */

### 原第 119-120 行（下方代码：`redrawSettingsSection = () => {`）

    /* 只重画当前分区的 body（保留设置页外壳与滚动位置），供刷新/修复/清除后调用；
     * 不再走 App 全量 render()，否则整页闪一下并跳回顶部。 */

### 原第 135-138 行（下方代码：`settingsSectionSetter(s.id);`）

        /* 【只写本地副本不够】切换分区后，开启高危功能等操作会触发
         * refresh() 重绘；renderSettings 开头会 syncCrossState() 从 app.js
         * 取回分区。若这里不写 setter，app.js 仍停在 'general'，重绘后
         * 用户就会从「高危功能」被弹回「通用」。 */

### 原第 151-152 行（下方代码：`const langRow = div('set-row', div('',`）

    /* ---- 语言选择放在最上面：它是「整个界面长什么样」的开关，
         比开机自启、托盘这些具体行为更高一层，用户找它时预期在第一屏 ---- */

### 原第 163-165 行（下方代码：`const norm = win.i18n && win.i18n.normalize ? win.i18n.normalize(curLang) : 'zh';`）

      /* 存的值可能是 'EN' / 'zh-CN' 这类变体（手改配置文件或旧版本留下的），
       * 直接赋给 select 会匹配不到 option、显示成空白（看起来像"没设置语言"）。
       * 统一过一遍 normalize 再落到两个合法值之一。 */

### 原第 172-174 行（下方代码：`try {`）

      /* 写盘失败不能继续切换：这个 select 的值已经先变了，如果只 catch 后
       * 照常 applyLang，用户会看到英文界面、以为保存成功，重启又回中文。
       * 浏览器预览没有持久化，允许只在本页生效。 */

### 原第 188-197 行（下方代码：`settingsSectionSetter('general');`）

      /* toast 必须在 applyLangLabels() **之后**发：
       * 重建会换掉整个 body，先发的那条会挂在已被丢弃的容器上，用户看不到。
       *
       * 【文案用的是**新**语言】applyLang(v) 已在上一步切好了当前语言，
       * 所以这里 T('settings.langSwitched.en/zh') 取到的是切换**之后**的语言。
       * 举例：从中文切到 English，提示语是英文的
       * 「Language switched to English」，而不是中文的「...切换为 English」。
       * 这是刻意的：切换后整壳已经是新语言了，提示跟随新语言才和界面一致；
       * 若混用旧语言，用户会看到「一半中文一半英文」的瞬间。
       * （早期注释写成「用户原来的语言更自然」，那是笔误，实现一直如此。） */

### 原第 239-240 行（下方代码：`hkInput.value = previous;`）

          /* 主进程拒绝新组合键时，输入框不能继续显示一个实际没生效的值；
           * 否则用户会以为已经换成新键，实际仍用旧键。 */

### 原第 248-250 行（下方代码：`try { await invoke(Channels.CHANNELS.APP.SET_HOTKEY, previous); } catch (e) { /* 回滚失败也无法再补救，至少提示已给 */ }`）

          /* 主进程已经换成新快捷键，但没写进磁盘；不把主进程拨回去，
           * 用户会看到“保存失败”却仍能用新键，重启后又会悄悄变回旧键。
           * 回滚主进程与输入框，保证界面、实际行为、磁盘三者一致。 */

### 原第 270-273 行（下方代码：`let hwPref = null;`）

    /* 【三态：null = 从没设置过，按"检测到就用"处理】
     * 用户的要求是「检测到可用硬件就默认开启」，所以没设置过时开关要显示为
     * "开"（前提是探测到硬件），而不是显示"关"却偷偷在用硬件 ——
     * 那种不一致比默认值本身更让人困惑。 */

### 原第 277-279 行（下方代码：`const hwStatus = div('field-hint set-status', T('settings.hwDetect'));`）

    /* 【状态与「为什么」都在开关这一行左侧】探测结果必须看得见：开了开关却没变快，
     * 得能分清是没装 ffmpeg 还是本机没有可用编码器。早期它被拆成第二条 set-row，
     * 「检测中…」就悬在两条分隔线之间；现在状态与 why 都紧跟说明，视觉上是一块。 */

### 原第 305-307 行（下方代码：`if ((hwPref === null || hwPref === undefined) && !hwTouched) hwSwitch.set(!!p.available);`）

      /* 没设置过时，把开关同步成"实际会不会走硬件"，让显示与行为一致。
       * 但用户已经手动点过开关就不能覆盖：否则探测在 1 秒后回来，
       * 会把用户刚做的选择拨回去，而 store 里其实已经是用户的值。 */

### 原第 309-310 行（下方代码：`if (!p.available && hwSwitch && typeof hwSwitch.setDisabled === 'function') hwSwitch.setDisabled(true);`）

      /* 本机没有可用硬件时把开关也禁掉：留着可点但永远不生效，
       * 用户会反复点它试图"修好"，那是最糟的交互。 */

### 原第 319-322 行（下方代码：`let kaLimit = 6;`）

    /* 【为什么要让用户自己调】
     * 保活页带着完整 DOM（截图/OCR 一页可能几十 MB）。
     * 常开十几个标签的人希望切回来别丢状态；只用两三个轻量工具的人
     * 希望别白占内存。这是纯偏好，没有"正确值"。 */

### 原第 334-335 行（下方代码：`kaSel.value = String(applyKeepAliveLimit(kaLimit));`）

    /* 存值越界时（手工改过配置文件）夹回合法区间再显示，
     * 否则 select.value 会变成空字符串，界面看起来像"没选"。 */

### 原第 337-338 行（下方代码：`let kaCurrent = kaSel.value;`）

    /* change 事件触发时 select 的值已经是新值，必须单独记住上一次
     * **成功应用**的值，否则失败回滚会把新值再赋一遍（看起来像没回滚）。 */

### 原第 361-370 行（下方代码：`const hkCard = div('card', div('card-title', T('settings.hotkeys')));`）

    /* ================= 快捷键自定义 =================
     * 【为什么值得做】Ctrl+K 原来是硬编码的。用户如果和别的软件撞键
     * （某些输入法、IDE、截图工具），没有任何办法绕开，只能不用这个功能。
     *
     * 【为什么存主进程】设置要跨重启保留。渲染层 localStorage 在切语言
     * 重建整壳时会随壳一起丢，所以走 STORE。
     *
     * 【非法组合当场拒绝】用 lib/hotkey.js 的 validate：无修饰键的单词键
     * 会干扰正常输入、系统保留键根本收不到、两个动作撞同一个键时后设的
     * 会静默失效 —— 这三类都在保存前拦下。 */

### 原第 387-389 行（下方代码：`const hkBox = h('input', {`）

      /* 录制框：点一下进入「请按键」，按下组合键就填进去。
       * 用 readonly input 而不是普通输入框 —— 用户不该手打，
       * 手打很容易拼出应用其实收不到的组合。 */

### 原第 418-421 行（下方代码：`const trial = {};`）

        /* 只按「改这一个」来校验，避免与别的动作撞键。
         * 不能只把已存在的自定义项放进 trial：漏掉的动作用的是默认键，
         * 例如 commandPalette 没有自定义项时默认 Ctrl+K，用户把
         * clipActions 设成 Ctrl+K，只校验 hkMap 会漏掉这次冲突。 */

### 原第 430-431 行（下方代码：`const previousHk = hkMap[act.id] || act.def;`）

        /* 先写盘再改内存与界面：写盘失败时不能显示“已保存”，
         * 否则重启后组合键会悄悄回到旧值。 */

### 原第 455-459 行（下方代码：`if (win.Hotkey) {`）

        /* 恢复默认也可能与另一个动作的自定义键撞车（例如用户先把
         * clipActions 改成 Ctrl+K，再恢复 commandPalette 的默认 Ctrl+K）。
         * 不校验就写盘，两个动作会静默失效一个。校验时必须把**所有**
         * 动作都按“自定义值或默认值”补全，否则被重置的这个动作不在
         * nextHkMap 里，validate 看不到它即将恢复的默认键。 */

### 原第 491-494 行（下方代码：`async function drawTray(body, token) {`）

  /* 原生托盘菜单不能换肤，但可以决定显示哪些动作。这里只做“开/关”：
   * 显示主界面和退出固定保留，任何用户都不该把托盘菜单关到没有出口。
   * 快捷项清单来自 lib/tray-actions.js，主进程与设置页共用，避免两边
   * 各写一份 id 表后出现「设置里能勾、菜单里没有」。 */

### 原第 507-508 行（下方代码：`body.appendChild(div('empty-tip', T('settings.trayUnavailable')));`）

      /* 读不到真实偏好时绝不能按默认值画勾选：用户随后一勾就会把
       * 自己原来的自定义项覆盖掉。宁可先不提供编辑入口。 */

### 原第 536-538 行（下方代码：`await invoke(Channels.CHANNELS.APP.SET_TRAY_ACTIONS, next);`）

          /* 主进程的 SET_TRAY_ACTIONS 会同时写 store 并重建菜单；
           * 这里不要再前置写一次 store，否则第二步失败时会出现
           * 「界面已回滚、store 却记住新值」的分叉。 */

### 原第 566-575 行（下方代码：`async function installCatalogApp(appId, stateEl, buttonEl, onInstalled) {`）

  /* ============ 通用：安装一个 app-catalog 里的软件 ============
   *
   * 依赖安装页和超级拖拽设置卡的压缩包行都要「一键安装 + 显示进度 + 失败回官网」。
   * 这段 UI 逻辑只放在设置模块内部，供本文件两个入口复用；拖拽浮层里的同名
   * 流程在 js/super-drop.js，卡片结构与状态节点不同，不强行合并。真正的
   * winget 能力仍在主进程 ipc/file-actions.js 的 SUPER.INSTALL 里。
   *
   * 调用方传 stateEl / buttonEl 并决定安装成功后的展示；本函数不假设
   * 卡片长什么样，因此设置页两个入口可以共用。
   */

### 原第 597-598 行（下方代码：`if (!alive()) return;`）

      /* 用户在安装期间离开了设置页：结果仍由主进程落盘，但不要再写已经
       * 脱离文档的节点（否则会留下对旧 DOM 的引用直到页面卸载）。 */

### 原第 605-606 行（下方代码：`if (stateEl) stateEl.textContent = T('settings.depsInstalledNoPath');`）

        /* winget 退出码为 0 但没在固定路径找到 exe：可能装到了别的盘。
         * 这不算失败，但也不能谎报「已就绪」。 */

### 原第 611-612 行（下方代码：`if (stateEl) stateEl.textContent = T('settings.depsBusy');`）

        /* 另一个窗口已经在装同一个软件。绝不能落到下面的「改为官网下载」：
         * 那会让用户以为浏览器没弹出来是程序坏了。 */

### 原第 637-650 行（下方代码：`async function drawSuperDrop(body, token) {`）

  /* ============ 设置 → 超级拖拽 ============
   *
   * 这个分区不是开关，而是一张「说明书」：把 lib/file-kind.js 里的文件类型
   * 和 lib/app-catalog.js 里的推荐软件摊开给用户看。面向的是不知道文件
   * 怎么打开的小白 —— 他们需要在拖入前先知道「这个工具能认什么、会推荐
   * 哪个软件」，而不是看到一个空白的拖拽框。
   *
   * 【数据不在这里复制第二份】格式与软件全部从 FileKind / AppCatalog
   * 现有目录生成；新增一种格式或换推荐软件时，设置页自动跟着变。
   *
   * 【检测状态只作提示】detected 只覆盖有固定安装路径的软件；标「未找到」
   * 不等于没装（可能装在 D 盘或绿色版），所以文案写「未找到」而不是
   * 「未安装」，并在底部说明这一点。
   */

### 原第 657-658 行（下方代码：`const loading = div('empty-tip dep-loading', T('settings.superDropLoading'));`）

    /* 检测要扫注册表与常见安装目录，慢的时候能明显感到卡顿。
     * 先放一条占位，用户至少知道页面正在加载，而不是点了没反应。 */

### 原第 699-700 行（下方代码：`const ORDER = ['video', 'image', 'vector', 'audio', 'pdf', 'word',`）

    /* 固定顺序：先媒体、文档，再文件、程序，最后是专业格式。
     * 与首页工具分类的直觉顺序一致，不按字母序。 */

### 原第 729-730 行（下方代码：`const searchRow = div('sdg-tools');`）

    /* 18 种格式一屏放不下；给一个搜索框，按格式名/扩展名即时过滤。
     * 不改变下拉框和检测逻辑，只是少让用户滚几屏。 */

### 原第 745-746 行（下方代码：`const q = String(search.value || '').trim().toLowerCase().replace(/^[\s.]+/, '');`）

      /* 用户从文件后缀复制过来的通常是 “.mp4”，而 data-search 里存的是
       * “mp4”；不剥掉前导点会让最自然的一种输法永远搜不到。 */

### 原第 760-762 行（下方代码：`card.dataset.kind = id;`）

      /* data-kind 让测试与脚本能按**类型 id** 找卡，与界面语言无关。
       * 之前只能靠标题文本匹配（'代码'），英文界面下找不到 ——
       * 2026-12-12 的 CI 就因为测试写了 includes('代码') 而红了 9 条。 */

### 原第 771-772 行（下方代码：`const extList = extsByKind[id];`）

      /* 扩展名全量放在 title 与搜索索引里即可；卡片正面只展示前 12 个，
       * 否则图片/代码卡的标签会堆成七八行，把相邻卡片拉得很高。 */

### 原第 794-797 行（下方代码：`if (isDesktop && app && app.alwaysAvailable) {`）

        /* 只有 alwaysAvailable 才是「不依赖安装路径也一定在」的系统能力
         * （例如 Windows 照片）。builtin 只表示「没有独立安装包 / 可由系统
         * 关联打开」，Word、Excel、3D 查看器等仍可能根本没装；把 builtin
         * 当成已安装会让设置页谎报「系统自带」，用户拖入文件后才发现打不开。 */

### 原第 802-803 行（下方代码：`return { installed: false, text: T('settings.superDropNotDetected') };`）

          /* 有固定路径却没命中，或目录里根本没有可检测路径，都按
           * 「未找到」提示；不能把「无法检测」写成「已安装」。 */

### 原第 807-808 行（下方代码：`return { installed: false, text: T('settings.superDropNotDetected') };`）

          /* builtin 但没有 alwaysAvailable：Word/Excel/3D 查看器这类
           * 依赖用户另装或系统应用商店的条目，同样不能报「已找到」。 */

### 原第 819-821 行（下方代码：`const kindForPref = Object.assign({}, kind, { id });`）

      /* 脚本不能因为“换编辑器”绕过风险提示，程序必须走系统确认；
       * 压缩包主按钮固定是解压；这三类在设置页也不提供下拉框，否则会
       * 保存一个卡片永远不用的偏好，用户会以为设置坏了。 */

### 原第 828-831 行（下方代码：`const archiveApps = appIds`）

          /* 压缩包主按钮仍是「解压」，不能改成某个第三方软件打开；但
           * 设置页要把可用的压缩软件都列出来，否则用户只看到 7-Zip，
           * 会以为 Bandizip / 360压缩 没被支持。每一行都带状态与补救入口：
           * 未安装 → 一键安装 / 官网下载；已安装 → 只留官网。 */

### 原第 857-858 行（下方代码：`if (installBtn) installBtn.remove();`）

                  /* winget 已返回成功但固定路径没找到时，再点一次安装只会
                   * 得到「已安装」，不会让路径出现；把按钮收掉，避免死循环。 */

### 原第 933-935 行（下方代码：`if (!prefReadOk) sel.disabled = true;`）

        /* 读不到已保存偏好时，select 里显示的是默认值，不是用户原来的选择。
         * 此时允许修改会把默认值整份写回去，覆盖掉读取失败前的偏好；
         * 先禁用选择，等刷新/重启重新读到偏好后再改。 */

### 原第 959-960 行（下方代码：`const picked = await win.api.invoke(Channels.CHANNELS.DIALOG.OPEN, {`）

            /* 用 win.api.invoke 而不是闭包里的 invoke：和卡片一致，
             * 也让「选择其他程序」能在 E2E 里替换对话框返回值。 */

### 原第 966-967 行（下方代码：`const file = Array.isArray(picked) ? picked[0] : picked;`）

            /* DIALOG.OPEN 返回 filePaths 数组；之前按字符串判断，导致
             * 下拉框选「选择其他程序…」后永远恢复原值。 */

### 原第 970-971 行（下方代码：`if (P && !P.isCustom(P.custom(file))) {`）

            /* 文件对话框的过滤器不是安全边界；P.set 会静默丢弃非 exe/com，
             * 但界面已经先显示成自定义程序，用户会以为保存成功。 */

### 原第 981-982 行（下方代码：`const previous = lastValue;`）

          /* 先保存“改之前”的值：change 事件触发时 sel.value 已经是新值，
           * 再读它会把取消自定义选择恢复成刚选中的“选择其他程序…”。 */

### 原第 1008-1009 行（下方代码：`preferred = previousPreferred;`）

            /* 写盘失败要把下拉框、内存偏好和按钮状态一起还原：
             * 只弹错误而不还原，界面会显示新选择，重启后又变回旧值。 */

### 原第 1057-1058 行（下方代码：`if (!prefReadOk) resetBtn.disabled = true;`）

    /* 偏好读取失败时，界面显示的是默认值；此时允许“恢复默认”会把用户
     * 原来的选择直接覆盖掉，所以先禁用，等刷新成功后再开放。 */

### 原第 1063-1071 行（下方代码：`const PREF_GROUPS = (win.SettingsSpec && win.SettingsSpec.prefGroups)`）

  /* ============ 设置 → 工具默认值 ============
   *
   * 【为什么只写一份循环而不是逐个手写 11 个 set-row】
   * 这些项的形状完全一样（一个标签 + 一句说明 + 一个控件），差异全在
   * lib/prefs-spec.js 的规格表里（默认值/区间/步长/单位）。
   * 手写 11 遍等于把规格表抄第二份 —— 改一处忘一处，而那正是把常量
   * 变成"统一的规格表"要避免的事。
   *
   * 分组只影响**显示顺序与标题**，不产生第二份数据源。 */

### 原第 1072-1074 行（下方代码：`const PREF_GROUPS = (win.SettingsSpec && win.SettingsSpec.prefGroups)`）

  /* 【偏好分组表在 lib/settings-spec.js】纯数据，零闭包依赖。
   * 与 SECTIONS 同一个道理：能安全抽出的只有"有哪些键、怎么分组"，
   * 真正绘制开关/下拉的部分依赖太多闭包状态，留在这里。 */

### 原第 1079-1090 行（下方代码：`async function drawDeps(body, token) {`）

  /* ============ 设置 → 依赖安装 ============
   *
   * "核心依赖"和"可选增强"分开：
   *   · 核心：FFmpeg（媒体工具）、LibreOffice（Office 转 PDF；有微软 Office 时可替代）；
   *   · 可选：7-Zip、Bandizip、360压缩、WPS、SumatraPDF、PotPlayer、Honeyview。
   *
   * 状态来自两条现成通道，不新开 IPC：
   *   · SUPER.DETECT  → app-catalog 里每个软件的固定路径探测；
   *   · FFMPEG.STATUS → 内部引擎是否可用。
   * 安装也复用 SUPER.INSTALL / FFMPEG.DOWNLOAD，进度走 SUPER.INSTALL_PROGRESS
   * 与 job:stream。这样依赖页不会成为第二套安装器，避免两边版本/参数漂移。
   */

### 原第 1101-1103 行（下方代码：`const loading = div('empty-tip dep-loading', T('settings.depsLoading'));`）

    /* 检测要跑 FFmpeg -version 和 Office COM，最坏会等好几秒。
     * 先把 body 清空再 await 会让设置页空白一片，像点坏了；这里先放一条
     * 轻量占位，拿到结果、通过 token 校验后再换成真正的卡片。 */

### 原第 1121-1124 行（下方代码：`if (!detected.libreoffice) {`）

        /* LibreOffice 固定路径没找到时，才去确认 Microsoft Office。
         * 先看 SUPER.DETECT 是否已经找到 Office 的 exe（免一次 COM 探测）；
         * 找不到再问 OFFICE.STATUS —— 它会起 PowerShell 探 COM，最坏要等
         * 它的 20 秒超时，这里最多等 2.5 秒，绝不把整页卡住。 */

### 原第 1256-1257 行（下方代码：`tag.textContent = T('settings.depsInstalledNoPath');`）

                /* winget 装完了但固定路径没找到：状态已由公共函数写成
                 * 「安装完成但未找到」，这里不再重复安装。 */

### 原第 1369-1370 行（下方代码：`if (key === 'liteMode' && win.AppExtras && win.AppExtras.applyLiteMode) win.AppExtras.applyLiteMode(v);`）

              /* 轻量模式要立刻生效，不能等下次启动：用户刚打开开关，
               * 期待的是"现在就少一点动画"，而不是"重启后才算数"。 */

### 原第 1376-1378 行（下方代码：`ctrl = h('select', { class: 'select input-sm' });`）

          /* 数值项用下拉而不是输入框：
           * ① 区间/步长已经在规格表里了，下拉天然不会越界；
           * ② 数字框要额外处理滚轮、空值、非数字，而下拉没有这些问题。 */

### 原第 1384-1388 行（下方代码：`ctrl.value = String(win.PrefsSpec.normalize(key, cur));`）

          /* 【normalize 保证返回值一定落在网格上】
           * 早期版本这里还要判"是否在选项里、否则回落到默认值"，
           * 那是在补偿 normalize 没做步长对齐的缺陷 —— 结果就是
           * 手工改配置文件写 80、界面显示成空选中（真机踩过）。
           * 现在对齐逻辑在规格层统一做好了，这里直接赋即可。 */

### 原第 1396-1397 行（下方代码：`ctrl.value = String(Prefs.get(key));`）

              /* Prefs.set 已把内存缓存回滚；这里把下拉框也拉回真实值，
               * 避免界面显示新值、磁盘还是旧值。 */

### 原第 1416-1417 行（下方代码：`const grid = div('theme-cards');`）

    /* Win11 风格主题卡片：迷你预览 + 点击即切换。
       预览色值全部走 CSS 变量（见下方 MODE_VARS），不再写死十六进制。 */

### 原第 1426-1427 行（下方代码：`const MODE_VARS = {`）

    /* 预览用 CSS 变量而不是写死色值：这样预览会跟着当前配色主题走，
       否则选了鎏金/樱粉，明暗预览里还是极地白的灰底，看着自相矛盾。 */

### 原第 1484-1485 行（下方代码：`let savedMode = m.id;`）

        /* 以磁盘里的值为准：写盘失败时 changeTheme 只弹错、不改主题，
         * 这里若直接设成 m.id 就会出现“勾在新卡片上、界面还是旧主题”。 */

### 原第 1528-1529 行（下方代码：`if (isDesktop) {`）

          /* 桌面版写盘失败不能继续换色并报“已应用”：那会让用户以为
           * 下次启动还会是这个配色。浏览器预览没有主进程存储，直接生效。 */

### 原第 1556-1557 行（下方代码：`const caps = Array.isArray(info.caps) ? info.caps : [];`）

    /* 横幅标题必须跟真实开关状态走：原先无论开了几项都写「未启用」，
     * 用户开启能力后回到本页会以为没有生效。 */

### 原第 1569-1570 行（下方代码：`bannerTextEl.textContent = enabledCount === 0 ? T('danger.text', { name: T('danger.category') })`）

      /* 【{name} 必须真的传进来】danger.text 带 {name} 占位符；不传会在界面漏出
       * 「{name}」，这里讲整个分区，所以传分区名。 */

### 原第 1580-1582 行（下方代码：`row.dataset.cap = c.id;`）

      /* 给行一个可寻址的标记：跳转时要靠它找到"这一项"。
       * data-cap 用能力 id（file-delete / junk-clean…），与主进程
       * DANGEROUS_CAPS 的 id 一致，不是显示名 —— 显示名会随语言变。 */

### 原第 1600-1601 行（下方代码：`c.enabled = v; updateDangerBanner();`）

          /* 原地更新，不调用 refresh()：全量重绘会让页面闪一下并把滚动打回顶部，
           * 且 drawDanger 异步完成前恢复 scrollTop 会被夹回 0。 */

### 原第 1610-1612 行（下方代码：`if (focusDangerCap === c.id) {`）

      /* 【定位到调用方指定的那个开关】
       * 这段必须在 row 已经 append 之后 —— scrollIntoView 对游离节点无效，
       * 拿不到布局也就没有滚动。 */

### 原第 1615-1617 行（下方代码：`row.classList.add('danger-row-focus');`）

        /* 高亮立刻加上，不等下一帧：异步画卡片的机器上 rAF 可能晚于
         * 测试/用户看到页面的时刻，晚加等于「跳过来却没有提示」。
         * 滚动与聚焦仍放到下一帧，那时 body 已经完成布局。 */

### 原第 1622-1623 行（下方代码：`try { const swEl = row.querySelector('.switch'); if (swEl) swEl.focus(); } catch (e) {}`）

          /* 把焦点也移过去，键盘用户可以立刻按空格开启 ——
           * 这正是这类"被门禁拦住"场景下用户唯一想做的动作。 */

### 原第 1631-1635 行（下方代码：`const envNote = div('field-hint', { style: { marginTop: '4px' } }, T('danger.envNote'));`）

    /* 【开发环境不走门禁，必须在这里说明而不是让用户/后来的审查者猜】
     * "改用户 PATH 却不在高危清单里"看起来像漏洞，实际是产品决策
     * （默认加入 + 可撤销 + 只写 HKCU + 改前备份）。不写明，下一个人
     * 会把它当缺陷加回门禁 —— 那会把「默认加入用户环境」的默认行为挡死。
     * 审查记录 docs/archive/reviews/review-round5.md P2-9 与交接文档坑 31 都指向这里。 */

### 原第 1648-1650 行（下方代码：`function drawHidden(body) {`）

  /* 「隐藏的卡片」分区。绘制逻辑在 lib/card-menu.js（它持有隐藏集合与持久化），
   * 这里只转发；模块缺失时给出空态而不是空白面板 —— 空白面板会让用户以为
   * 「设置项丢了」，而实际只是脚本没加载。 */

### 原第 1660-1670 行（下方代码：`async function drawCrashSection(body, token) {`）

  /* ============ 崩溃日志（设置 → 数据 的最后一个分区） ============
   * 打包后的 exe 没有控制台，出问题时用户手上没有任何可查的东西。
   * 这里给一个入口：上次是否异常退出 / 有没有日志 / 能不能直接发给我们。
   *
   * 【为什么日志正文要点开才读】
   * 日志可能有几十 KB。设置页一打开就读会把整段文本塞进 IPC 与 DOM，
   * 而 99% 的情况下用户并不需要看它 —— 只在点「查看」时才按需拉。
   *
   * 【为什么单独一个函数而不是塞进 drawData】
   * drawData 已经有一堆 await，出错时的 token 校验会越来越难跟踪。
   * 拆开之后这一段的失败只影响它自己的区块，不会让整个「数据」面板空白。 */

### 原第 1709-1710 行（下方代码：`viewBtn.dataset.crashView = '1';`）

    /* data 属性只为可测性：文案随语言变（"查看" / "View"），
     * 测试按文本找按钮在英文界面下会失效。 */

### 原第 1741-1746 行（下方代码：`function drawFactorySection(body, token) {`）

  /* ============ 恢复出厂设置（数据页的最后一个动作） ============
   * 放在崩溃日志之后，而不是夹在「清除使用记录」旁边：它清空的范围包含
   * 收藏、快捷项与笔记，破坏性远大于日常清理，需要用户滚到页尾才能碰到。
   *
   * 备份由主进程负责。界面只做二次确认和忙碌态，不自己删任何文件 ——
   * 渲染层没有权限知道 userData 下哪些目录属于应用，哪些是用户文件。 */

### 原第 1778-1781 行（下方代码：`function openUpdateHistory(versions, currentVersion) {`）

  /* ============ 更新历史（关于页内） ============
   * 数据来自 docs/release-notes/vX.Y.Z.md（见 lib/release-notes.js）。
   * 列表只取元数据，点开某一版才通过 IPC 读正文 —— 设置页打开时
   * 不该为了一个折叠区把 50 多份 Markdown 全搬进渲染进程。 */

### 原第 1810-1811 行（下方代码：`if (!content.isConnected) return;`）

        /* 弹窗已经关掉时不再发 IPC：setTimeout(fill, 0) 可能在用户
         * 快速关闭后才执行，日志内容没必要再读。 */

### 原第 1844-1846 行（下方代码：`if (item.open) setTimeout(fill, 0);`）

      /* details 在 modal 的 body 回调里才真正挂到 DOM。这里同步调用 fill()
       * 时 content 还没连接，若 IPC 恰好很快返回，isConnected 检查会把结果
       * 丢掉，首个版本永远停在「正在读取」。推迟到本轮调用栈结束后再读。 */

### 原第 1893-1897 行（下方代码：`async function drawAbout(body, token) {`）

  /* ============ 关于（设置页的一个分区，不再是独立页面） ============
     原来「关于」是侧栏一级入口、独占一整页，但内容只有版本号、运行环境三行
     和「检查更新」，一页装这点东西太薄，还多占一个导航位。
     现在作为设置的第五个分区，复用同一套 set-row 排版。
     注意：它仍然是**唯一的版本/更新入口**，别处不要再放检查更新。 */

### 原第 1899-1900 行（下方代码：`cleanupAboutSection();`）

    /* 正常入口已经由 drawBody 清理过一次；这里再兜一次，保证直接调用
     * drawAbout（测试/极端分支）也不会把上一份订阅带进来。 */

### 原第 1902-1905 行（下方代码：`if (win.App && typeof win.App.onCleanup === 'function' && !aboutCleanupRegistered) {`）

    /* 页面级退订必须在下一次 await 之前登记：GET_INFO / 更新历史都可能
     * 等一会儿，用户若在这段时间离开设置页，runPageCleanup 已经清空队列，
     * 之后回来的异步绘制再登记清理函数就会挂到下一页上，旧订阅永远没人退。
     * 这里先登记；清理器同时让 drawToken 前进，下面 await 回来会直接放弃。 */

### 原第 1923-1926 行（下方代码：`let updUnsub = null;`）

    /* 本次「检查更新」的退订函数，存在这个页面的闭包里。
     * 之前是每次点击都 win.App.onCleanup(() => unsub…)，而 onCleanup 按
     * 函数引用去重，每次都是新闭包 → 去重必然失效，连点五次就积五个。
     * 改成页面级只登记一个清理：它读的是这段闭包里最新的 updUnsub。 */

### 原第 1934-1938 行（下方代码：`const autoUpdLine = h('div', {`）

    /* ===== 自动更新（NSIS 安装版）=====
     * 这一块只在安装版有意义：便携版没有安装目录可替换，主进程
     * 的 shouldAutoUpdate 会直接判定为 portable 并跳过。
     * 【为什么不显示在便携版】让用户看到"自动更新"却没有效果是最差的体验，
     * 所以这里先查状态，state 为 idle 且不是安装版就整块隐藏。 */

### 原第 1944-1945 行（下方代码：`installNowBtn.disabled = true;`）

      /* 【这里必须用户主动点】下载是静默的，安装不是。
       * 主进程还会再查一次"有没有任务在跑"，有就拒绝 —— 避免把用户的活扔掉。 */

### 原第 1980-1981 行（下方代码：`try {`）

    /* 订阅主进程推来的状态（下载进度等）。
     * 【必须登记退订】这是全局通道，不订阅会自动累积。 */

### 原第 1987-1990 行（下方代码：`const cleanupAbout = () => {`）

    /* 把本次绘制的两条退订合成一个清理器。分区切换时 drawAbout 开头会
     * 主动调用上一份；页面离开时由只登记一次的 App.onCleanup 兜底。
     * 这样既不会在分区来回切换时累积监听，也不会因为每次重画都登记新
     * 闭包而让 onCleanup 的去重失效。 */

### 原第 2017-2019 行（下方代码：`body.appendChild(autoUpdLine);`）

    /* 【自动更新那块挂在这里】手动检查/下载的 UI 在上面（updLine + updActions），
     * 自动更新是独立的一条状态 + 一个「立即重启安装」按钮，两者不冲突：
     * 手动那块负责便携版，自动这块只对安装版显示。 */

### 原第 2033-2034 行（下方代码：`const runToken = token;`）

      /* 这次绘制对应的令牌：用户切到别的分区后 drawToken 会变，
       * 已经发出的检查/下载回调不能再往脱离文档的旧节点里写。 */

### 原第 2042-2043 行（下方代码：`if (updUnsub) { try { updUnsub(); } catch (e) {} updUnsub = null; }`）

      /* 上一次点击可能还挂着订阅（下载未完成时离开页面），先退掉再开新的，
       * 否则连点几次就有几份 job:stream 监听同时更新同一个 updLine。 */

### 原第 2045-2054 行（下方代码：`let dlId = null;`）

      /* 【dlId / unsub 必须在 try 之外声明 —— 这不是风格问题，是正确性问题】
       * let 是块级作用域：写在 try 里面，finally 就是另一个块，读不到它，
       * 运行时会抛 `ReferenceError: dlId is not defined`（是抛错，不是 undefined）。
       *
       * 后果比「变量为空」严重得多：
       *   · finally 里排在 dlId 后面的 `updUnsub = unsub;` 永远执行不到 ——
       *     那句「失败路径也要退订」的注释完全落空，监听器就一直挂在这个页面上；
       *   · try 里的 return 被 finally 抛出的异常顶掉，checkUpdate 每次都以
       *     rejected promise 结束（调用方拿不到正常返回值）；
       *   · 用户完全看不见：UI 文案在抛错之前就已经写进 updLine 了。 */

### 原第 2063-2064 行（下方代码：`if (!r.assetUrl) { updLine.textContent = T('update.manual', { latest: r.latest, url: r.htmlUrl || 'https://github.com/xi`）

        /* 安装版走 electron-updater 时没有 assetUrl；htmlUrl 缺失时也必须
         * 回退到一个真实可用的页面，不能把 undefined 拼进文案。 */

### 原第 2081-2082 行（下方代码：`updUnsub = unsub;`）

        /* 先登记，分区切换时 cleanupAboutSection 才能立即退掉这条监听；
         * 只等 finally 才赋 updUnsub 的话，用户在下载期间切页会漏掉。 */

### 原第 2140-2142 行（下方代码：`if (typeof section === 'string' && section) {`）

    /* 【必须走 setter】settingsSection 是 app.js 持有的跨域状态（renderContent 也读它）。
     * 本地副本只是绘制缓存，直接写本地会让「跳到某个分区」的请求丢失 ——
     * 实测表现是点「高危功能」跳转后仍停在「通用」。 */

### 原第 2147-2150 行（下方代码：`focusDangerCap = (typeof capId === 'string' && capId) ? capId : null;`）

    /* 【定位请求必须先记在模块级】showView → render → renderSettings 是一条
     * 同步链路，drawDanger 又要在开关渲染完之后才滚动 —— 中间隔着一次 await
     * （它要先问主进程要能力清单）。用模块级变量把意图带过去，
     * 比往整条链路里传参数改动面小得多。 */

### 原第 2164-2167 行（下方代码：`if (typeof module === 'object' && module && module.exports) module.exports = api;`）

  /* 【与 lib/sort-tools.js、lib/pinyin.js 保持同一写法】
   * root 是 globalThis，直接取属性 tsc 会报
   * "Property 'Settings' does not exist on type typeof globalThis"。
   * 这是项目里所有 UMD 模块的统一写法。 */
