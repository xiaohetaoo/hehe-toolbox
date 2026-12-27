'use strict';
/* 数据文件（hehe-data.json）的初始形状 —— 全项目唯一一份。
 *
 * ============ 为什么单独抽出来 ============
 * main.js 的 storeData 初值、lib/store-shape 的结构规整、lib/config-bundle 的
 * 可迁移键类型，三处都在假设「每个顶层键是数组还是对象」。原来三处各写
 * 一份字面量，R246 就出了这样的事：config-bundle 把 autostartBackup 写成
 * type:'object'，而 store 里它是 [] —— 结果开机自启备份永远导不出去
 * （build 因类型不符跳过），手工包也被 validate 判 BAD_FIELD 整包拒绝；
 * 夹具同时写错成 { enabled:true }，所以测试全绿。
 *
 * 抽到这里后：main.js 用它建 storeData，config-bundle 的测试直接对照
 * makeDefaultStore() 的 typeof 判断，type 与真实形状不再可能漂移。
 */
function makeDefaultStore(schemaVersion) {
  return {
    schemaVersion,
    settings: {},
    favorites: [],
    recents: [],
    recentsPinned: [],
    quicklaunch: [],
    commands: [],
    clipHistory: [],
    notes: [],
    autostartBackup: [],
    opHistory: [],
  };
}

/** 可迁移键的类型（'array' | 'object'）—— 从同一份默认值推导，不手写第二份。 */
function typeOfKey(key) {
  const v = makeDefaultStore(0)[key];
  if (Array.isArray(v)) return 'array';
  if (v && typeof v === 'object') return 'object';
  return 'scalar';
}

module.exports = { makeDefaultStore, typeOfKey };
