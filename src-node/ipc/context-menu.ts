/* 右键菜单管理：读取文件/文件夹 shell 菜单项，启用/禁用 LegacyDisable。 */

import { CHANNELS } from '../lib/channels';

const CTX_ROOTS: Array<[string, string]> = [
  ['HKCR\\*\\shell', '文件 · 自定义菜单'],
  ['HKCR\\*\\shellex\\ContextMenuHandlers', '文件 · 扩展处理器'],
  ['HKCR\\Directory\\shell', '文件夹 · 自定义菜单'],
  ['HKCR\\Directory\\shellex\\ContextMenuHandlers', '文件夹 · 扩展处理器'],
  ['HKCR\\Folder\\shell', '所有对象 · 自定义菜单'],
  ['HKCR\\AllFilesystemObjects\\shellex\\ContextMenuHandlers', '全部对象 · 扩展处理器'],
];

interface CtxItem {
  key: string;
  keyPath: string;
  name: string;
  display: string;
  command: string;
  disabled: boolean;
  hasCommand: boolean;
}
interface RunResult { stdout: string }
interface ContextMenuDeps {
  handle: (channel: string, listener: (...args: unknown[]) => unknown) => void;
  runCmd: (cmd: string, args: string[], opts: Record<string, unknown>) => Promise<RunResult>;
}

function applyValue(cur: CtxItem, vn: string, vd: string, inCommandKey: boolean): void {
  if (vn === '' && inCommandKey) cur.command = vd;
  else if (vn === '') cur.display = vd;
  else if (vn === 'LegacyDisable') cur.disabled = true;
  else if (vn === 'Command' && !cur.command) cur.command = vd;
}

function parseRegLines(key: string, stdout: string, items: CtxItem[]): void {
  const rootFull = key.replace(/^HKCR/i, 'HKEY_CLASSES_ROOT');
  let cur: CtxItem | null = null, inCommandKey = false;
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (/^HKEY_CLASSES_ROOT/i.test(line)) {
      const sub = line.slice(rootFull.length).replace(/^\\/, '');
      if (sub && !sub.includes('\\')) {
        cur = { key, keyPath: line, name: sub, display: '', command: '', disabled: false, hasCommand: false };
        items.push(cur);
        inCommandKey = false;
      } else if (cur && sub === cur.name + '\\command') { cur.hasCommand = true; inCommandKey = true; }
      else inCommandKey = false;
      continue;
    }
    const m = line.match(/^\s{4}(.+?)\s{2,4}REG_(\S+)\s*(.*)$/);
    if (!m || !cur) continue;
    const vn = m[1].replace(/^\(默认\)$|^\(Default\)$/i, '');
    applyValue(cur, vn, m[3].trim(), inCommandKey);
  }
}

export = function register(deps: ContextMenuDeps): void {
  const { handle, runCmd } = deps;
  handle(CHANNELS.CTXMENU.LIST, async () => {
    const groups: Array<{ key: string; label: string; items: CtxItem[] }> = [];
    for (const [key, label] of CTX_ROOTS) {
      const items: CtxItem[] = [];
      try {
        const r = await runCmd('reg', ['query', key, '/s'], { timeout: 20000, encoding: 'gbk', allowNonZero: true });
        parseRegLines(key, r.stdout, items);
      } catch (err) { /* 键不存在或无权限读取 */ }
      groups.push({ key, label, items });
    }
    return groups;
  });
  handle(CHANNELS.CTXMENU.TOGGLE, async (_e: unknown, item: unknown, disable: unknown) => {
    const FULL_ROOTS = CTX_ROOTS.map(([k]) => k.replace(/^HKCR/i, 'HKEY_CLASSES_ROOT'));
    const kp = String((item && typeof item === 'object' && 'keyPath' in item ? (item as { keyPath?: unknown }).keyPath : '') || '');
    const upper = kp.toUpperCase();
    const allowed = FULL_ROOTS.some((root) => upper === root.toUpperCase() || upper.startsWith(root.toUpperCase() + '\\'));
    if (!allowed) throw new Error('非法的注册表路径，已拒绝：' + kp);
    const root = FULL_ROOTS.find((r) => upper === r.toUpperCase() || upper.startsWith(r.toUpperCase() + '\\'));
    if (!root) throw new Error('非法的注册表路径，已拒绝：' + kp);
    const depth = kp.slice(root.length).split('\\').filter(Boolean).length;
    if (depth > 2) throw new Error('注册表路径层级过深，已拒绝：' + kp);
    if (disable) {
      await runCmd('reg', ['add', kp, '/v', 'LegacyDisable', '/t', 'REG_SZ', '/d', '', '/f'], { timeout: 10000 });
    } else {
      await runCmd('reg', ['delete', kp, '/v', 'LegacyDisable', '/f'], { timeout: 10000 });
    }
    return true;
  });
};