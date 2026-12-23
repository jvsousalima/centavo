import { read as readDecimal, type Decimal } from '../tax/decimal';

/** Reads a CSV with commas, semicolons or tabs, quoted or not. */
export function parseTable(source: string): string[][] {
  const text = source.replace(/^\uFEFF/, '');
  const first = text.slice(0, text.search(/\r?\n|$/));
  const count = (mark: string) => first.replace(/"[^"]*"/g, '').split(mark).length;
  const mark = [';', '\t', ','].reduce((best, one) => (count(one) > count(best) ? one : best));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell.trim()) {
      quoted = true;
      cell = '';
    } else if (c === mark) {
      row.push(cell.trim());
      cell = '';
    } else if (c === '\n') {
      rows.push([...row, cell.trim()]);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) rows.push([...row, cell.trim()]);
  return rows.filter((cells) => cells.some(Boolean));
}

export const simple = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Finds the row of headings and says in which column each thing is. */
export function headings<K extends string>(rows: string[][], names: Record<K, string[]>, needed: NoInfer<K>[]): { start: number; column: Partial<Record<K, number>> } | null {
  for (let start = 0; start < Math.min(rows.length, 20); start++) {
    const cells = rows[start]!.map(simple);
    const column: Partial<Record<K, number>> = {};
    const taken = new Set<number>();
    for (const key of Object.keys(names) as K[]) {
      const place = names[key].map((name) => cells.findIndex((cell, i) => !taken.has(i) && cell === name)).find((i) => i >= 0);
      if (place !== undefined) {
        column[key] = place;
        taken.add(place);
      }
    }
    if (needed.every((key) => column[key] !== undefined)) return { start: start + 1, column };
  }
  return null;
}

/** "1.234,56", "1,234.56", "R$ 10", "-5,00", "5,00 D" and "(5,00)". */
export function amount(text: string | undefined): Decimal | null {
  let rest = (text ?? '').replace(/R\$|\s|\u00A0/g, '');
  const negative = /^\(.*\)$|^-|-$|D$/i.test(rest);
  rest = rest.replace(/[()]|^[+-]|-$|[CD]$/gi, '');
  if (!/^\d[\d.,]*$/.test(rest)) return null;
  const comma = rest.lastIndexOf(',');
  const point = rest.lastIndexOf('.');
  if (comma >= 0 && point >= 0) rest = comma > point ? rest.replaceAll('.', '').replace(',', '.') : rest.replaceAll(',', '');
  else if (comma >= 0) rest = rest.split(',').length > 2 ? rest.replaceAll(',', '') : rest.replace(',', '.');
  // Without a comma, "1.234.567" can only be thousands. "1.234" alone stays as written: it may be a quantity.
  else if (rest.split('.').length > 2) rest = rest.replaceAll('.', '');
  const value = readDecimal(rest);
  return value && negative ? { n: -value.n, s: value.s } : value;
}

/** 31/12/2026, 31-12-26, 2026-12-31 and 20261231 become 2026-12-31. */
export function day(text: string | undefined): string | null {
  const value = (text ?? '').trim();
  const parts = /^(\d{4})-?(\d\d)-?(\d\d)/.exec(value);
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d\d)\b/.exec(value);
  const [year, month, date] = parts ? [parts[1]!, parts[2]!, parts[3]!] : local ? [local[3]!.padStart(4, '20'), local[2]!, local[1]!] : [];
  if (!year) return null;
  const result = `${year}-${month!.padStart(2, '0')}-${date!.padStart(2, '0')}`;
  const real = new Date(`${result}T00:00:00Z`);
  return !Number.isNaN(real.getTime()) && real.toISOString().startsWith(result) ? result : null;
}
