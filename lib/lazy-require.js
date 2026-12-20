'use strict';
/* 延迟加载重依赖：调用时才 require，避免拖慢主进程启动。
 * 用变量传模块名，防止 tsc 把第三方压缩源码拉进类型检查。 */
module.exports = function lazyRequire(id) { return require(id); };
