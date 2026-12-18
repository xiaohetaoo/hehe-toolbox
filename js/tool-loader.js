/* 工具脚本按需加载器：首页/搜索只依赖 js/tool-manifest.js 的元数据，
 * 真正打开某个工具页时才加载它所在的 js/tools/*.js。
 * 同一文件只加载一次，并发打开共享同一 Promise；失败后清掉记录允许重试。 */
(function () {
  const loaded = new Map();

  function depsFor(file) {
    const deps = [];
    if (file === 'js/tools/target-size.js' ||
        (file.startsWith('js/tools/media/') && file !== 'js/tools/media/shared.js')) {
      deps.push('js/tools/media/shared.js');
    }
    if (file === 'js/tools/file-tools.js' || file === 'js/tools/file-unlock.js') {
      deps.push('js/tools/archive-tools.js');
    }
    return deps;
  }

  function loadOne(file) {
    if (loaded.has(file)) return loaded.get(file);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = file;
      s.async = false;
      s.onload = () => resolve();
      s.onerror = () => {
        if (s.parentNode) s.parentNode.removeChild(s);
        loaded.delete(file);
        reject(new Error('工具脚本加载失败：' + file));
      };
      (document.head || document.documentElement).appendChild(s);
    });
    loaded.set(file, p);
    return p;
  }

  async function ensure(file) {
    if (!file) return;
    for (const dep of depsFor(file)) await ensure(dep);
    await loadOne(file);
  }

  window.ToolLoader = { ensure, preload: ensure, depsFor };
})();