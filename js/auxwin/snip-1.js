  // 跟随主窗口的配色主题
  (function () {
    var ids = ['polar','mist','jade','violet','rose','gold','teal','sand','mono'];
    function apply(id) { if (ids.indexOf(id) !== -1) document.documentElement.dataset.accent = id; }
    function setLang(l) {
      var next = l === 'en' ? 'en' : 'zh-CN';
      if (document.documentElement.lang === next) return false;
      document.documentElement.lang = next;
      return true;
    }
    try {
      var q = new URLSearchParams(location.search);
      var accent = q.get('accent');
      if (accent) apply(accent);
      if (q.get('lang')) setLang(q.get('lang'));
    } catch (e) {}
    if (window.hehe && window.hehe.on) {
      try { window.hehe.on('aux:accent', apply); } catch (e) {}
      try {
        window.hehe.on(window.Channels.CHANNELS.APP.UI_PREFS_CHANGED, function (p) {
          if (setLang(p && p.lang)) {
            /* 通知本窗口的 DOM 逻辑：语言变了，按钮/title/提示要即时重画。
             * UI_PREFS_CHANGED 也会随主题/主色广播；语言没变就不要重画。 */
            try { window.dispatchEvent(new Event('hehe-lang')); } catch (e) {}
          }
        });
      } catch (e) {}
    }
  })();
  // canvas 不能直接用 CSS 变量，取计算后的主色
  // 注意：必须待在本脚本块内。放在结束标签之后会被 HTML 解析器当正文文本，
  // 页面上直接显示源码，且函数根本没定义——render() 一进“已有选区”分支就抛
  // ReferenceError，选区遮罩/手柄/标注全都被跳过，用户框选时毫无反馈。
  /* eslint-disable-next-line no-unused-vars -- accentPrimary 在本文件内没有调用点，但保留有实际用途：它是这个文件对外提供的能力之一，删掉会让读者以为功能不存在；而且已有测试按名字搜它，删名字要同步改断言。这类该由重构解决，不该顺手删。 */
  function accentPrimary() {
    try {
      return getComputedStyle(document.documentElement).getPropertyValue('--aux-primary').trim() || '#165DFF';
    } catch (e) { return '#165DFF'; }
  }
