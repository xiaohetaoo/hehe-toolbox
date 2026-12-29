/* 批量操作「失败明细」文本的拼装（TypeScript 源）。 */
export interface FailItem {
  from: string;
  to: string;
  err: string;
}

export function buildFailText(ok: number, failures: FailItem[] | null | undefined, limit = 15): string {
  const list = Array.isArray(failures) ? failures : [];
  const shown = Math.max(0, Number(limit) || 0) || 15;
  const head = `成功 ${ok} 个，失败 ${list.length} 个：\n\n`;
  const body = list.slice(0, shown)
    .map((f) => `${f.from}\n  → ${f.to}\n  原因：${f.err}`).join('\n\n');
  const more = list.length > shown ? `\n\n…还有 ${list.length - shown} 个未列出` : '';
  return head + body + more;
}