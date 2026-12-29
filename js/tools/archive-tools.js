/* 压缩包工具辅助模块：把全局拖拽送来的文件分流到「压缩槽 / 解压槽」。
 *
 * 这里故意不 register 任何工具页。ZIP 页的注册放在 js/tools/file-unlock.js
 * （同属文件处理，且该文件本来就是未迁移正文的中文工具页）；7z 页仍在
 * js/tools/file-tools.js。两个页面都通过 window.ArchiveTools.routePending
 * 调用同一份分流规则，避免「zip 页修好了、7z 页仍落错槽」的行为漂移。
 *
 * 拆出来的原因：file-tools.js 已是巨型文件，维护性棘轮不允许它继续变长；
 * 分流规则放在独立模块里，两个调用点共享，也方便单独 review。
 */
(function () {
    const { toast } = window.ui;
    function tr(key, fallback) {
        try {
            const i = window.i18n;
            if (i && typeof i.t === 'function') {
                const v = i.t(key);
                if (v && v !== key)
                    return v;
            }
        }
        catch (e) { }
        return fallback;
    }
    /* 把全局拖拽送来的文件按「压缩包 / 普通文件」分流到同一页的两个入口。
     *
     * 【为什么不能靠 filePicker 自动接住】
     * 压缩页通常有两个（7z 页有三个）文件选择器。filePicker 默认会在自己的
     * setTimeout(0) 里无条件 takePending，创建顺序在前的「压缩」入口就会先把
     * 队列取走 —— 用户把一个已经压好的 zip 拖进来，看到文件落进压缩槽，解压
     * 槽空空如也。这不是文案问题，而是同一个页面有两个入口却没有意图路由。
     *
     * 【现在的规则】
     *   · 压缩包 → 解压入口（单文件槽位，有多个时取第一个并提示）；
     *   · 普通文件 → 压缩入口（可多选，文件夹也能压缩）；
     *   · 混合拖入时两边各拿各的，不丢文件。
     *
     * 【为什么放在 setTimeout(0)】两个 picker 还在 render 中创建，等这一轮
     * 渲染结束再消费，避免 onChange 读取尚未挂到 DOM 的控件。openWithTool
     * 的 1.5 秒兜底计时器也会在这之前被消费，不会误报「工具不支持拖入」。
     */
    function routeArchivePending(toolId, archivePicker, otherPicker, isArchivePath) {
        setTimeout(() => {
            try {
                const D = window.DropOpen;
                if (!D || typeof D.takePending !== 'function')
                    return;
                const pending = D.takePending(toolId, 30000);
                if (!pending || !Array.isArray(pending.paths) || !pending.paths.length)
                    return;
                const archives = [];
                const others = [];
                for (const p of pending.paths) {
                    let yes = false;
                    try {
                        yes = !!isArchivePath(p);
                    }
                    catch (e) {
                        yes = false;
                    }
                    (yes ? archives : others).push(p);
                }
                /* 解压入口都是 single：把第一个压缩包放进去，避免 fileList 的
                 * single 语义把前面的静默顶掉，用户不知道发生了什么。 */
                if (archives.length) {
                    archivePicker.add(archives[0]);
                    if (archives.length > 1) {
                        toast(tr('archiveTools.oneArchive', '一次只能解压一个压缩包，已放入第一个'), 'info', 2500);
                    }
                }
                if (others.length)
                    otherPicker.add(others);
            }
            catch (e) { /* 分流是增强，失败不能影响工具主功能 */ }
        }, 0);
    }
    /* 把「按扩展名分流」绑到页面的第一个入口上。
     *
     * 【为什么还需要这个】上面的 routeArchivePending 只在**新建页面**时调用。
     * 工具页被保活复用（js/app.js 的 keepAlive 分支）时不会重新 render，只会在
     * 第一个 picker 上调 consumePendingDrop —— 而 consumePendingDrop 只认一个
     * 入口，混合拖入时普通文件会被解压入口过滤掉。绑定 routePending 后，复用
     * 路径也能走同一份分流规则。
     */
    function bindPendingRoute(picker, routeFn) {
        /* 调用方传进来的是 filePicker 返回的 API 对象（不是元素）；
         * 真正挂在 DOM 上、被 app.js 取到的是 picker.el.__picker。兼容两种形态，
         * 避免调用点为了拿元素而多写一层 .el。 */
        const api = picker && picker.__picker
            ? picker.__picker
            : (picker && picker.el && picker.el.__picker ? picker.el.__picker : picker);
        if (api && typeof routeFn === 'function')
            api.routePending = routeFn;
    }
    /* 7z 页与 ZIP 页共用；导出挂在 window 上，调用方不需要知道实现文件。 */
    window.ArchiveTools = {
        routePending: routeArchivePending,
        bindPendingRoute,
    };
})();
