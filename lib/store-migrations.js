'use strict';
/* hehe-data.json 的版本与迁移。
 *
 * ============ 解决什么 ============
 * store 是单个 JSON 文件，字段会随版本增加/改名。此前只有
 * lib/store-shape.js 做「顶层类型规整」：它能挡住 favorites 被写成对象，
 * 但挡不住「旧版本字段含义变了」——后者需要按版本号逐级迁移。
 *
 * 现在文件顶部写 `schemaVersion`：
 *   · 没有版本号（旧文件）按 0 处理；
 *   · 0 → 1 建立版本基线（字段结构由 store-shape 继续规整）；
 *   · 未来版本比当前程序新时只读打开，绝不把新字段写没。
 *
 * 迁移函数必须是**纯函数**：不读文件、不写文件、不依赖 Electron，
 * 这样可以用旧版本样本直接测试，不会碰用户数据。
 */

const CURRENT_SCHEMA_VERSION = 1;

/**
 * 把一个版本迁移到下一个版本。
 * 目前只有 0 → 1；后续新增版本时在这里追加 case，并保留旧 case。
 * @param {any} data
 * @param {number} from
 * @returns {{data:any, to:number, changed:boolean}}
 */
function migrateOne(data, from) {
  const next = Object.assign({}, data);
  if (from === 0) {
    /* 版本 1 没有字段改名，只是把「无版本号」明确成基线。
     * 旧版本的 favorites/notes 等字段原样保留，交给 store-shape 做类型规整。 */
    next.schemaVersion = 1;
    return { data: next, to: 1, changed: true };
  }
  return { data: next, to: from, changed: false };
}

/**
 * 迁移整份 store。
 * @param {any} raw JSON.parse 后的对象
 * @returns {{ok:boolean, data:any, fromVersion:number, toVersion:number,
 *   migrated:boolean, readOnly:boolean, reason?:string}}
 */
function migrateStore(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false, data: null, fromVersion: 0, toVersion: CURRENT_SCHEMA_VERSION,
      migrated: false, readOnly: false, reason: 'root',
    };
  }

  const rawVersion = raw.schemaVersion;
  let from = 0;
  if (rawVersion !== undefined) {
    if (!Number.isInteger(rawVersion) || rawVersion < 0) {
      /* 版本号坏掉时按旧文件处理，而不是拒绝启动。字段值仍然会被
       * store-shape 规整；迁移后会写回一个合法版本号。 */
      from = 0;
    } else {
      from = rawVersion;
    }
  }

  /* 【未来版本只读】用户可能先用了新版程序，又回退到旧版。
   * 旧版不认识新字段，若照常保存会把它们静默删掉。这里保留原数据、
   * 阻断写盘，由主进程的 STORE.HEALTH 告诉界面「数据来自更新版本」。 */
  if (from > CURRENT_SCHEMA_VERSION) {
    return {
      ok: true, data: raw, fromVersion: from, toVersion: CURRENT_SCHEMA_VERSION,
      migrated: false, readOnly: true, reason: 'future',
    };
  }

  let data = raw;
  let to = from;
  let migrated = false;
  while (to < CURRENT_SCHEMA_VERSION) {
    const step = migrateOne(data, to);
    /* 【防死循环】migrateOne 没有对应版本的 case 时会原样返回 `to: from`。
     * 现在 CURRENT_SCHEMA_VERSION 是 1，循环最多走一步；但将来把版本加到 2
     * 而忘了补 `from === 1` 的分支时，这里会变成 100% CPU 的无限循环 ——
     * 启动阶段直接卡死，用户只能杀进程。检测到「没有前进」就补一个当前
     * 版本号收尾，让结构规整层继续兜底，而不是把进程拖住。 */
    if (step.to === to) {
      data = Object.assign({}, data, { schemaVersion: CURRENT_SCHEMA_VERSION });
      to = CURRENT_SCHEMA_VERSION;
      migrated = true;
      break;
    }
    data = step.data;
    to = step.to;
    migrated = migrated || step.changed;
  }

  /* 即使版本号已经是当前值，也确保字段存在；旧文件没有这个键时补上。 */
  if (data.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    data = Object.assign({}, data, { schemaVersion: CURRENT_SCHEMA_VERSION });
    migrated = true;
  }

  return {
    ok: true, data, fromVersion: from, toVersion: CURRENT_SCHEMA_VERSION,
    migrated, readOnly: false,
  };
}

module.exports = { CURRENT_SCHEMA_VERSION, migrateStore, migrateOne };
