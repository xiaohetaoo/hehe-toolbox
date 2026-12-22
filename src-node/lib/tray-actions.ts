/* 托盘菜单快捷动作的纯数据与收敛规则。 */

export type TrayActionKind = 'snip' | 'pin' | 'ocr' | 'tool';
export interface TrayActionItem {
  id: string;
  kind: TrayActionKind;
  toolId?: string;
  zh: string;
  en: string;
  defaultOn: boolean;
}

const ITEMS: readonly TrayActionItem[] = [
  { id: 'snip', kind: 'snip', zh: '截图标注', en: 'Annotate screenshot', defaultOn: true },
  { id: 'pin', kind: 'pin', zh: '贴剪贴板图片', en: 'Pin clipboard image', defaultOn: true },
  { id: 'ocr', kind: 'ocr', zh: 'OCR 剪贴板图片', en: 'OCR clipboard image', defaultOn: true },
  { id: 'notes', kind: 'tool', toolId: 'local-notes', zh: '记事', en: 'Notes', defaultOn: true },
  { id: 'clipboard', kind: 'tool', toolId: 'clipboard-history', zh: '剪贴板历史', en: 'Clipboard history', defaultOn: false },
  { id: 'color', kind: 'tool', toolId: 'color-picker', zh: '屏幕取色', en: 'Screen color picker', defaultOn: false },
  { id: 'record', kind: 'tool', toolId: 'screen-rec', zh: '屏幕录制', en: 'Screen recording', defaultOn: false },
  { id: 'calculator', kind: 'tool', toolId: 'calculator', zh: '计算器', en: 'Calculator', defaultOn: false },
  { id: 'quicklaunch', kind: 'tool', toolId: 'quick-launch', zh: '快捷启动', en: 'Quick launch', defaultOn: false },
];

const BY_ID = new Map<string, TrayActionItem>(ITEMS.map((item) => [item.id, item]));
const DEFAULT_IDS: string[] = ITEMS.filter((item) => item.defaultOn).map((item) => item.id);

function copy(item: TrayActionItem): TrayActionItem {
  return {
    id: item.id,
    kind: item.kind,
    toolId: item.toolId,
    zh: item.zh,
    en: item.en,
    defaultOn: !!item.defaultOn,
  };
}

export function all(): TrayActionItem[] { return ITEMS.map(copy); }
export function defaults(): string[] { return DEFAULT_IDS.slice(); }

export function isValid(id: unknown): boolean {
  return typeof id === 'string' && BY_ID.has(id);
}

export function normalize(value: unknown): string[] {
  if (!Array.isArray(value)) return defaults();
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of value) {
    if (!isValid(id) || seen.has(String(id))) continue;
    seen.add(String(id));
    out.push(String(id));
  }
  return out;
}

export function label(item: TrayActionItem | null | undefined, lang?: string): string {
  if (!item) return '';
  return lang === 'en' ? item.en : item.zh;
}

export function get(id: unknown): TrayActionItem | null {
  const item = typeof id === 'string' ? BY_ID.get(id) : undefined;
  return item ? copy(item) : null;
}