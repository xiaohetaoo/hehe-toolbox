/* 启动进度窗的渲染脚本（独立于 app.js，必须先于主界面尽快跑完） */
(function () {
  var q = new URLSearchParams(location.search);
  var html = document.documentElement;
  var isEn = q.get('lang') === 'en';
  var EN = {
    '正在启动…': 'Starting…', '加载界面…': 'Loading UI…', '准备界面…': 'Preparing UI…',
    '读取配置…': 'Reading settings…', '准备就绪': 'Ready'
  };
  var tr = function (s) { return (isEn && EN[s]) ? EN[s] : s; };
  if (isEn) {
    html.lang = 'en';
    document.title = 'HEHE Toolbox · Starting';
    var nameEl = document.querySelector('.name');
    if (nameEl) nameEl.textContent = 'HEHE Toolbox';
    var init = document.getElementById('label');
    if (init) init.textContent = tr(init.textContent);
  }
  if (q.get('theme') === 'dark') html.dataset.theme = 'dark';
  var accent = q.get('accent');
  if (accent) html.dataset.accent = accent;
  var ver = q.get('v');
  if (ver) document.getElementById('ver').textContent = 'v' + ver;

  var fill = document.getElementById('fill');
  var label = document.getElementById('label');
  var pct = document.getElementById('pct');

  var target = 8;   // 主进程推来的目标百分比
  var cur = 8;      // 实际展示的百分比
  var done = false;

  function paint() {
    var n = Math.round(cur);
    fill.style.width = n + '%';
    pct.textContent = n + '%';
  }
  paint();

  /* 两次事件之间进度条不能「卡死」：用缓动缓慢逼近目标。
     实测主进程从 window-created 到 ready-to-show 有数百毫秒空档，
     没有这个缓动，进度条会一直停在同一个数字上。
     【done 时自停】原来只判 `if (done) return;`，定时器本身仍在每 60ms
     空转一次，直到主进程关窗。虽然窗一关就随页面销毁，但这一段是启动
     最敏感的时候，白跑的空 tick 没有理由留着。 */
  var tickTimer = setInterval(function () {
    if (done) { clearInterval(tickTimer); return; }
    if (cur < target) cur = Math.min(target, cur + Math.max(0.6, (target - cur) * 0.12));
    paint();
  }, 60);

  if (window.hehe && window.hehe.on) {
    window.hehe.on('splash:step', function (d) {
      if (!d) return;
      if (typeof d.pct === 'number') target = Math.max(target, Math.min(99, d.pct));
      if (d.label && d.label !== label.textContent) {
        /* 阶段文字换掉时做一次极短的交替淡入：
           直接替换会让这 0.7 秒里唯一有信息量的东西"跳"一下，看起来像故障。
           用 opacity 过渡而不是换元素，避免触发重排。 */
        label.style.opacity = '0.25';
        setTimeout(function () { label.textContent = tr(d.label); label.style.opacity = '1'; }, 90);
      }
    });
    window.hehe.on('splash:done', function () {
      done = true; cur = 100; target = 100; paint();
      label.textContent = tr('准备就绪');
      label.style.opacity = '1';
      document.body.classList.add('out'); // 淡出，主进程随后关闭本窗口
    });
  }
})();
