/* CSV 表格 → 对象数组（「CSV / JSON 互转」工具的 CSV→JSON 半边）。
 * 表头用 defineProperty 建自有属性，避免 __proto__ 等原型 setter 静默丢列；
 * 表头重名按「name(2)」规则改名并经 rowsToObjectsDetailed 报告。
 */

export interface HeaderKeysResult {
  keys: string[];
  renamed: Array<{ from: string; to: string }>;
}

export interface RowsObjectsDetailed {
  rows: Array<Record<string, string>>;
  renamed: Array<{ from: string; to: string }>;
}

export function headerKeys(header: unknown[]): HeaderKeysResult {
  const list = Array.isArray(header) ? header : [];
  const used = new Set<string>();
  const keys: string[] = [];
  const renamed: Array<{ from: string; to: string }> = [];
  for (let i = 0; i < list.length; i++) {
    const hd = list[i];
    const raw = hd == null ? '' : String(hd).trim();
    const base = raw || ('列' + (i + 1));
    let k = base;
    if (used.has(k)) {
      for (let n = 2; n < 10000; n++) {
        const cand = base + '(' + n + ')';
        if (!used.has(cand)) { k = cand; break; }
      }
      renamed.push({ from: base, to: k });
    }
    used.add(k);
    keys.push(k);
  }
  return { keys, renamed };
}

function makeRow(keys: string[], row: unknown[]): Record<string, string> {
  const o: Record<string, string> = {};
  keys.forEach((k, i) => {
    const v = row[i] == null ? '' : (row[i] as string);
    Object.defineProperty(o, k, {
      value: v,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  });
  return o;
}

export function rowsToObjects(rows: unknown): Array<Record<string, string>> {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length < 2) return [];
  const keys = headerKeys(list[0] as unknown[]).keys;
  return list.slice(1).map((r) => {
    const row = Array.isArray(r) ? r : [];
    return makeRow(keys, row);
  });
}

export function rowsToObjectsDetailed(rows: unknown): RowsObjectsDetailed {
  const list = Array.isArray(rows) ? rows : [];
  if (list.length < 2) return { rows: [], renamed: [] };
  const { keys, renamed } = headerKeys(list[0] as unknown[]);
  const out = list.slice(1).map((r) => {
    const row = Array.isArray(r) ? r : [];
    return makeRow(keys, row);
  });
  return { rows: out, renamed };
}

export function parseRows(text: unknown, sep?: string): string[][] {
  const s = String(text == null ? '' : text);
  const d = sep == null || sep === '' ? ',' : String(sep);
  const multi = d.length > 1;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQ = false;
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inQ) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') {
      if (field.trim() === '') { field = ''; inQ = true; quoted = true; } else field += c;
    } else if (multi ? s.startsWith(d, i) : c === d) {
      row.push(field); field = ''; quoted = false;
      if (multi) i += d.length - 1;
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field);
      if (quoted || row.length > 1 || row[0] !== '') rows.push(row);
      row = []; field = ''; quoted = false;
    } else field += c;
  }
  row.push(field);
  if (quoted || row.length > 1 || row[0] !== '') rows.push(row);
  return rows;
}

const FORMULA_TRIGGER = /^[\s]*[=+\-@]|^[\t\r]/;
export function neutralizeFormula(s: string): string {
  return FORMULA_TRIGGER.test(s) ? "'" + s : s;
}

export function escapeCell(value: unknown, sep?: string, opts?: { formulaGuard?: boolean }): string {
  const d = sep == null || sep === '' ? ',' : String(sep);
  let s = value == null ? '' : String(value);
  if (!opts || opts.formulaGuard !== false) s = neutralizeFormula(s);
  const needQuote = s.indexOf(d) >= 0 || s.indexOf('"') >= 0
    || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0;
  return needQuote ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function formatRows(rows: unknown, sep?: string, opts?: { formulaGuard?: boolean }): string {
  const d = sep == null || sep === '' ? ',' : String(sep);
  const list = Array.isArray(rows) ? rows : [];
  return list.map((r) => (Array.isArray(r) ? r : []).map((v) => escapeCell(v, d, opts)).join(d)).join('\n');
}