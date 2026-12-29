/* 辅助窗口公共外壳：跟随主窗口配色与语言（由 snip.html 加载）。 */
(function () {
    const ids = ['polar', 'mist', 'jade', 'violet', 'rose', 'gold', 'teal', 'sand', 'mono'];
    function apply(id) { if (ids.indexOf(id) !== -1)
        document.documentElement.dataset.accent = id; }
    function setLang(l) {
        const next = l === 'en' ? 'en' : 'zh-CN';
        if (document.documentElement.lang === next)
            return false;
        document.documentElement.lang = next;
        return true;
    }
    try {
        const q = new URLSearchParams(location.search);
        const accent = q.get('accent');
        if (accent)
            apply(accent);
        if (q.get('lang'))
            setLang(q.get('lang') || undefined);
    }
    catch (e) { }
    const bridge = window.hehe;
    if (bridge && bridge.on) {
        try {
            bridge.on('aux:accent', apply);
        }
        catch (e) { }
        try {
            bridge.on(window.Channels.CHANNELS.APP.UI_PREFS_CHANGED, function (p) {
                if (setLang(p && p.lang)) {
                    try {
                        window.dispatchEvent(new Event('hehe-lang'));
                    }
                    catch (e) { }
                }
            });
        }
        catch (e) { }
    }
    // canvas 不能直接用 CSS 变量，取计算后的主色
    function accentPrimary() {
        try {
            return getComputedStyle(document.documentElement).getPropertyValue('--aux-primary').trim() || '#165DFF';
        }
        catch (e) {
            return '#165DFF';
        }
    }
    window.accentPrimary = accentPrimary;
})();
