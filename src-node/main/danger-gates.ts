/* 主进程高危能力门禁清单与开关：CAP_TEXT、通道映射、DANGEROUS.SET/LIST。 */

type CapId =
  | 'file-delete'
  | 'junk-clean'
  | 'recycle-empty'
  | 'process-kill'
  | 'service-stop'
  | 'system-power'
  | 'hosts-edit'
  | 'registry-edit'
  | 'dir-move'
  | 'acl-repair'
  | 'restore-point-delete'
  | 'shell-command';

interface CapInfo { name: string; desc: string }
type CapTextPack = Record<CapId, [string, string]>;
interface ChannelsLike {
  DANGEROUS: { LIST: string; SET: string; TOOL_CAPS: string };
}
interface StoreGetLike { (key: string, def?: unknown): unknown }
interface StoreSetLike { (key: string, value: unknown): boolean | void }
interface HandleLike { (channel: string, listener: (e: unknown, ...args: unknown[]) => unknown): void }
interface DangerGateDeps {
  handle: HandleLike;
  CH: ChannelsLike;
  storeGet: StoreGetLike;
  storeSet: StoreSetLike;
  getUiLang: () => string;
}

export = function createDangerGates({ handle, CH, storeGet, storeSet, getUiLang }: DangerGateDeps) {
const CAP_TEXT: Record<'zh' | 'en', CapTextPack> = {
  zh: {
    'file-delete': ['删除文件', '删除重复文件、空目录、笔记、剪贴板图片等（不进回收站）'],
    'junk-clean': ['垃圾清理', '清理临时文件、浏览器缓存、缩略图、下载目录安装包与系统日志（安装包默认不勾选）'],
    'recycle-empty': ['清空回收站', '永久清空系统回收站，不可恢复'],
    'process-kill': ['结束进程', '强制结束任意进程，未保存数据会丢失'],
    'service-stop': ['停止系统服务', '停止正在运行的 Windows 服务，依赖它的程序可能异常退出'],
    'system-power': ['关机 / 重启 / 休眠', '执行关机、重启、休眠等系统电源操作（锁屏与睡眠不受限制）'],
    'hosts-edit': ['编辑 Hosts', '写入系统 hosts 文件并刷新 DNS，影响全机解析'],
    'registry-edit': ['注册表与右键菜单', '删除开机自启项、切换 Win11 经典右键菜单'],
    'dir-move': ['目录搬家（建链接替身）', '把目录搬到别处并在原位置建目录联接；失败时可能留下坏链接'],
    'acl-repair': ['取得所有权 / 修复权限', '改文件所有者并授予完全控制；会放宽该路径（及其子项）的访问权限'],
    'restore-point-delete': ['删除系统还原点', '删除卷影副本（系统还原点）；不可恢复，且会同时清掉该卷上的其它卷影副本'],
    'shell-command': ['自定义 Shell 命令', '执行自定义 CMD / PowerShell 或任意外部程序（命令收藏页及自定义命令）；工具内置系统命令不受影响'],
  },
  en: {
    'file-delete': ['Delete files', 'Delete duplicate files, empty folders, notes, clipboard images, etc. (bypassing the Recycle Bin)'],
    'junk-clean': ['Junk cleanup', 'Clean temp files, browser caches, thumbnails, downloaded installers and system logs (installers are unchecked by default)'],
    'recycle-empty': ['Empty Recycle Bin', 'Permanently empty the Recycle Bin; this cannot be undone'],
    'process-kill': ['Kill processes', 'Force-kill \u0061ny process; unsaved work is lost'],
    'service-stop': ['Stop services', 'Stop running Windows services; programs that depend on them may fail'],
    'system-power': ['Shutdown / restart / hibernate', 'Shut down, restart or hibernate the system (lock and sleep are not restricted)'],
    'hosts-edit': ['Edit hosts', 'Write the system hosts file and flush DNS; affects name resolution machine-wide'],
    'registry-edit': ['Registry and context menu', 'Remove startup entries, switch to the Windows 11 classic context menu'],
    'dir-move': ['Folder move (with link)', 'Move a folder elsewhere and leave a directory junction behind; a failed run may leave a broken link'],
    'acl-repair': ['Take ownership / repair permissions', 'Change the owner and grant full control; widens access for that path and everything under it'],
    'restore-point-delete': ['Delete restore points', 'Delete shadow copies (restore points); cannot be undone and also clears other shadow copies on that volume'],
    'shell-command': ['Custom shell commands', 'Run custom CMD / PowerShell commands or arbitrary external programs (Saved Commands and custom commands); built-in system tools are not affected'],
  },
};
/* 清单顺序即设置页展示顺序（显式列出，不靠对象键顺序）。 */
const DANGEROUS_CAP_IDS: readonly CapId[] = [
  'file-delete', 'junk-clean', 'recycle-empty', 'process-kill', 'service-stop',
  'system-power', 'hosts-edit', 'registry-edit', 'dir-move', 'acl-repair',
  'restore-point-delete', 'shell-command',
];
function isCapId(value: unknown): value is CapId {
  return typeof value === 'string' && (DANGEROUS_CAP_IDS as readonly string[]).includes(value);
}
function language(): 'zh' | 'en' {
  return getUiLang() === 'en' ? 'en' : 'zh';
}
function capText(id: CapId): CapInfo {
  const pack = CAP_TEXT[language()];
  const pair = pack[id] || CAP_TEXT.zh[id] || [id, ''];
  return { name: pair[0], desc: pair[1] };
}
const DANGEROUS_CAPS = {} as Record<CapId, CapInfo>;
for (const id of DANGEROUS_CAP_IDS) {
  Object.defineProperty(DANGEROUS_CAPS, id, { get() { return capText(id); }, enumerable: true });
}
// 默认全部关闭；用户在设置里开启的存到 settings.dangerousCaps（数组）
function dangerousEnabled(cap: string): boolean {
  const list = storeGet('settings.dangerousCaps', []);
  return Array.isArray(list) && list.indexOf(cap) !== -1;
}
function enabledList(): string[] {
  const list = storeGet('settings.dangerousCaps', []);
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
}
// 需要高危权限的 IPC 通道 → 所属能力
const CAP_GATED_CHANNELS: Record<string, CapId> = {
  'fs:delete': 'file-delete',
  'fs:delete-empty': 'file-delete',
  'fs:rename': 'file-delete',
  'clip:remove-images': 'file-delete',
  'fs:clean-junk': 'junk-clean',
  'sys:recycle-empty': 'recycle-empty',
  'proc:kill': 'process-kill',
  'file:unlock': 'process-kill',
  'svc:action': 'service-stop',
  'hosts:write': 'hosts-edit',
  'hosts:restore': 'hosts-edit',
  'autostart:delete': 'registry-edit',
  'autostart:enable': 'registry-edit',
  'ctxmenu:classic': 'registry-edit',
  // 逐条禁用/启用右键菜单项改的是同一类 HKCR 键，与「Win11 经典菜单」等价，
  // 之前漏在门禁外：没开开关的用户也能直接调它写注册表。
  'ctxmenu:toggle': 'registry-edit',
  /* 清理僵尸链接 = 删除文件系统条目，按删除门禁管 */
  'link:remove': 'file-delete',
  'dir:move': 'dir-move',
  'acl:repair': 'acl-repair',
  /* 删除还原点会连带清掉该卷的其它卷影副本，且不可恢复 —— 单独能力 */
  'sys:restore-delete': 'restore-point-delete',
};
// sys:power 通道里既有危险动作（关机/重启/休眠）也有无害动作（锁屏/睡眠），
// 睡眠只是把内存转成待机状态、不会丢数据，所以不纳入高危门禁。
const DANGEROUS_POWER_ACTIONS: readonly string[] = ['hibernate', 'restart', 'shutdown'];
const GATE_TEXT: Record<'zh' | 'en', (name: string) => string> = {
  zh: (name) => `「${name}」属于高危功能，已默认关闭。请到「设置 → 高危功能」中开启后再使用。`,
  en: (name) => `"${name}" is a high-risk feature and is currently off. Enable it under Settings → High-risk features first.`,
};
function dangerousDenied(cap: CapId): string {
  return GATE_TEXT[language()](DANGEROUS_CAPS[cap].name);
}
const GATE_ADVICE: Record<'zh' | 'en', (name: string) => string> = {
  zh: (name) => `打开「设置 → 高危功能」，找到「${name}」并打开开关，然后重试。`,
  en: (name) => `Open Settings → High-risk features, turn on "${name}", then try again.`,
};
function dangerousDeniedAdvice(cap: CapId): string {
  return GATE_ADVICE[language()](DANGEROUS_CAPS[cap].name);
}
handle(CH.DANGEROUS.LIST, () => ({
  caps: DANGEROUS_CAP_IDS.map(id => ({
    id, name: DANGEROUS_CAPS[id].name, desc: DANGEROUS_CAPS[id].desc, enabled: dangerousEnabled(id),
  })),
  enabled: DANGEROUS_CAP_IDS.filter(dangerousEnabled),
}));
handle(CH.DANGEROUS.SET, (e, cap, on) => {
  if (!isCapId(cap)) throw new Error('未知的高危功能项');
  const list = new Set<string>(enabledList());
  if (on) list.add(cap); else list.delete(cap);
  storeSet('settings.dangerousCaps', [...list]);
  return { id: cap, enabled: Boolean(on) };
});
// 工具 id → 涉及的高危能力。渲染层据此把工具卡片标红。
// 显式列出而不是从通道名反推：通道前缀（fs:、sys:…）跟工具 id 对不上，
// 反推会把「文件处理」整个模块都标红，失去区分意义。
const TOOL_DANGEROUS_CAPS: Record<string, CapId[]> = {
  'junk-clean': ['junk-clean'],
  'empty-dir-clean': ['file-delete'],
  'batch-rename': ['file-delete'],
  'batch-ext': ['file-delete'],
  'dedupe': ['file-delete'],
  'local-notes': ['file-delete'],
  'clipboard-history': ['file-delete'],
  'process-manager': ['process-kill'],
  'file-unlock': ['process-kill'],
  'port-occupy': ['process-kill'],
  'services-power': ['service-stop'],
  'quick-ops': ['system-power', 'recycle-empty'],
  'hosts-edit': ['hosts-edit'],
  'autostart': ['registry-edit'],
  'command-collection': ['shell-command'],
  'win-classic-menu': ['registry-edit'],
  'dir-move': ['dir-move'],
  'link-doctor': ['file-delete'],
  /* 诊断（acl:diagnose）是只读的，不进这张表；只有真正改权限的 acl:repair 计入 */
  'acl-repair': ['acl-repair'],
  'restore-points': ['restore-point-delete'],
};
handle(CH.DANGEROUS.TOOL_CAPS, () => {
  const out: Record<string, { caps: CapId[]; enabled: boolean }> = {};
  for (const [tool, caps] of Object.entries(TOOL_DANGEROUS_CAPS)) {
    out[tool] = { caps, enabled: caps.some(c => dangerousEnabled(c)) };
  }
  return out;
});

  return {
    CAP_TEXT, CAP_GATED_CHANNELS, DANGEROUS_CAP_IDS, DANGEROUS_CAPS, DANGEROUS_POWER_ACTIONS,
    TOOL_DANGEROUS_CAPS, GATE_TEXT, GATE_ADVICE, dangerousEnabled, dangerousDenied, dangerousDeniedAdvice, capText,
  };
};