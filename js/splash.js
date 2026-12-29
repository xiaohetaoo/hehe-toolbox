/* 启动进度窗的渲染脚本（TypeScript 源，独立于 app.js）。 */
(function () {
    const q = new URLSearchParams(location.search);
    const html = document.documentElement;
    const isEn = q.get('lang') === 'en';
    const EN = {
        '正在启动…': 'Starting…', '加载界面…': 'Loading UI…', '准备界面…': 'Preparing UI…',
        '读取配置…': 'Reading settings…', '准备就绪': 'Ready'
    };
    const tr = (s) => (isEn && EN[s]) ? EN[s] : s;
    if (isEn) {
        html.lang = 'en';
        document.title = 'HEHE Toolbox · Starting';
        const nameEl = document.querySelector('.name');
        if (nameEl)
            nameEl.textContent = 'HEHE Toolbox';
        const init = document.getElementById('label');
        if (init)
            init.textContent = tr(init.textContent || '');
    }
    if (q.get('theme') === 'dark')
        html.dataset.theme = 'dark';
    const accent = q.get('accent');
    if (accent)
        html.dataset.accent = accent;
    const ver = q.get('v');
    if (ver) {
        const verEl = document.getElementById('ver');
        if (verEl)
            verEl.textContent = 'v' + ver;
    }
    const fill = document.getElementById('fill');
    const label = document.getElementById('label');
    const pct = document.getElementById('pct');
    let target = 8;
    let cur = 8;
    let done = false;
    function paint() {
        const n = Math.round(cur);
        fill.style.width = n + '%';
        pct.textContent = n + '%';
    }
    paint();
    const tickTimer = setInterval(() => {
        if (done) {
            clearInterval(tickTimer);
            return;
        }
        if (cur < target)
            cur = Math.min(target, cur + Math.max(0.6, (target - cur) * 0.12));
        paint();
    }, 60);
    const hehe = Object(window).hehe;
    if (hehe && hehe.on) {
        hehe.on('splash:step', (d) => {
            if (!d)
                return;
            if (typeof d.pct === 'number')
                target = Math.max(target, Math.min(99, d.pct));
            if (d.label && d.label !== label.textContent) {
                label.style.opacity = '0.25';
                setTimeout(() => { label.textContent = tr(d.label || ''); label.style.opacity = '1'; }, 90);
            }
        });
        hehe.on('splash:done', () => {
            done = true;
            cur = 100;
            target = 100;
            paint();
            label.textContent = tr('准备就绪');
            label.style.opacity = '1';
            document.body.classList.add('out');
        });
    }
})();
