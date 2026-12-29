/* 把正则匹配偏移还原成行号与行文本（TypeScript 源）。 */
export function lineTextAt(text: unknown, offset: unknown, maxLen?: unknown): string {
  const s = String(text == null ? '' : text);
  const idx = Math.max(0, Math.min(s.length, Number(offset) || 0));
  let a = idx;
  while (a > 0 && s.charCodeAt(a - 1) !== 10) a--;
  let b = idx;
  while (b < s.length && s.charCodeAt(b) !== 10) b++;
  const line = s.slice(a, b).replace(/\r$/, '');
  const cap = Number.isFinite(maxLen) && Number(maxLen) > 0 ? Math.floor(Number(maxLen)) : 300;
  return line.length > cap ? line.slice(0, cap) + '…' : line;
}
export function hitsByLine(text: unknown, matches: unknown, maxLen?: unknown): Array<{ line: number; text: string }> {
  const s = String(text == null ? '' : text);
  const out: Array<{ line: number; text: string }> = [];
  if (!s) return out;
  if (!Array.isArray(matches) || !matches.length) return out;
  let pos = 0;
  let line = 0;
  let lastLine = -1;
  for (const raw of matches) {
    const m = raw as { i?: unknown } | null | undefined;
    const idx = Number(m && m.i);
    if (!Number.isFinite(idx) || idx < pos || idx > s.length) continue;
    while (pos < idx) {
      if (s.charCodeAt(pos) === 10) line++;
      pos++;
    }
    if (line === lastLine) continue;
    lastLine = line;
    out.push({ line: line + 1, text: lineTextAt(s, idx, maxLen) });
  }
  return out;
}