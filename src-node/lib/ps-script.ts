/* Windows PowerShell 脚本编码约定（TypeScript 源）。 */
const BOM = '\uFEFF';
export function withBom(text: unknown): string {
  const s = String(text == null ? '' : text);
  return s.startsWith(BOM) ? s : BOM + s;
}
export { BOM };