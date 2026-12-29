export type LineOpId = 'trim' | 'noblank' | 'dedup' | 'sort' | 'sortd' | 'reverse' | 'num' | 'length';

export function applyLineOp(op: string, lines: string[]): string[] {
  switch (op) {
    case 'trim':
      return lines.map((l: string) => l.trim());
    case 'noblank':
      return lines.filter((l: string) => l.trim() !== '');
    case 'dedup':
      return [...new Set(lines)];
    case 'sort':
      return [...lines].sort((a: string, b: string) => a.localeCompare(b, 'zh'));
    case 'sortd':
      return [...lines].sort((a: string, b: string) => b.localeCompare(a, 'zh'));
    case 'reverse':
      return [...lines].reverse();
    case 'num':
      return lines.map((l: string, i: number) => `${i + 1}. ${l}`);
    case 'length':
      return [...lines].sort((a: string, b: string) => a.length - b.length);
    default:
      return lines.slice();
  }
}

export function addAffix(lines: string[], prefix: string, suffix: string): string[] {
  return lines.map((l: string) => prefix + l + suffix);
}

export function decodeJoinText(raw: string): string {
  return raw.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
}

export function joinLines(lines: string[], joinText: string): string[] {
  return [lines.join(joinText)];
}

export function decodeSplitSep(raw: string): string {
  return raw.replace(/\\t/g, '\t');
}

export function splitLinesBySep(lines: string[], sep: string): string[] {
  return lines.flatMap((l: string) => l.split(sep));
}

export interface TextStats {
  chars: number;
  noSpace: number;
  lines: number;
  paras: number;
  cn: number;
  en: number;
  nums: number;
  words: number;
  top: Array<[string, number]>;
}

export function countTextStats(text: string): TextStats {
  const chars = [...text].length;
  const noSpace = [...text.replace(/\s/g, '')].length;
  const lines = text.split(/\r?\n/).length;
  const cn = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const en = (text.match(/[a-zA-Z]+/g) || []).length;
  const nums = (text.match(/\d+/g) || []).length;
  const words = en + cn + nums;
  const paras = text.split(/\n\s*\n/).filter((p: string) => p.trim()).length;
  const freq = new Map<string, number>();
  for (const w of text.toLowerCase().match(/[a-zA-Z][a-zA-Z'-]*|[\u4e00-\u9fff]{2,}|\d+/g) || []) {
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
  return { chars, noSpace, lines, paras, cn, en, nums, words, top };
}

export type CaseOpId = 'upper' | 'lower' | 'sentence' | 'title' | 'camel' | 'pascal' | 'snake' | 'kebab' | 'invert';

export function applyCaseOp(op: string, s: string): string {
  switch (op) {
    case 'upper':
      return s.toUpperCase();
    case 'lower':
      return s.toLowerCase();
    case 'sentence':
      return s.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (_m: string, p: string, c: string) => p + c.toUpperCase());
    case 'title':
      return s.toLowerCase().replace(/(^|[\s\-_([{/])([a-z])/g, (_m: string, p: string, c: string) => p + c.toUpperCase());
    case 'camel':
      return s.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_m: string, c: string) => c.toUpperCase());
    case 'pascal': {
      const c = s.toLowerCase().replace(/[^a-z0-9]+(.)/g, (_m: string, x: string) => x.toUpperCase());
      return c.charAt(0).toUpperCase() + c.slice(1);
    }
    case 'snake':
      return s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase();
    case 'kebab':
      return s.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();
    case 'invert':
      return [...s].map((c: string) => c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()).join('');
    default:
      return s;
  }
}