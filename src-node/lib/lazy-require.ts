/* 延迟加载重依赖（TypeScript 源）。 */
function lazyRequire(id: string): unknown { return require(id); }
export = lazyRequire;