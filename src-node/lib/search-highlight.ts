/* 搜索结果命中词高亮（TypeScript 源）。 */
export function escapeRe(s: unknown): string { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
export function highlightHit(text: unknown, q: unknown, escapeHtml?: ((x: unknown) => string) | null): string {
  const esc = escapeHtml || ((x: unknown) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as Record<string, string>)[c] || c));
  const safe = esc(text == null ? '' : text);
  const tokens = String(q || '').trim().split(/\s+/).filter(Boolean).map((t) => escapeRe(esc(t)));
  if (!tokens.length) return safe;
  tokens.sort((a, b) => b.length - a.length);
  return safe.replace(new RegExp('(' + tokens.join('|') + ')', 'gi'), '<mark class="sr-hit">$1</mark>');
}