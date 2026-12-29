/* 拼音首字母（TypeScript 源）。 */
export const ANCHORS: Array<[string, string]> = [
  ['a', '吖'], ['b', '八'], ['c', '嚓'], ['d', '哒'], ['e', '俄'],
  ['f', '发'], ['g', '旮'], ['h', '哈'], ['j', '击'], ['k', '咖'],
  ['l', '垃'], ['m', '妈'], ['n', '拿'], ['o', '喔'], ['p', '趴'],
  ['q', '七'], ['r', '然'], ['s', '仨'], ['t', '他'], ['w', '挖'],
  ['x', '夕'], ['y', '丫'], ['z', '匝'],
];
let collator: Intl.Collator | { compare: (x: string, y: string) => number } | null = null;
function cmp(a: string, b: string): number {
  if (!collator) {
    try { collator = new Intl.Collator('zh-CN'); }
    catch (e) { collator = { compare: (x: string, y: string) => x.localeCompare(y, 'zh-CN') }; }
  }
  return collator.compare(a, b);
}
export function initialOf(ch: string): string | null {
  if (!/[\u4e00-\u9fa5]/.test(ch)) return null;
  let best: string | null = null;
  for (let i = 0; i < ANCHORS.length; i++) {
    if (cmp(ANCHORS[i][1], ch) <= 0) best = ANCHORS[i][0];
  }
  return best || 'a';
}
export function toInitials(text: unknown): string {
  const s = String(text == null ? '' : text);
  let out = '';
  for (const ch of s) {
    if (/[\u4e00-\u9fa5]/.test(ch)) out += initialOf(ch);
    else out += ch;
  }
  return out;
}
export function toInitialKey(text: unknown): string {
  return toInitials(text).toLowerCase().replace(/[^a-z0-9]/g, '');
}