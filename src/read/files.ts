import { unzipSync } from 'fflate';
import { t } from '../language';
import type { Papers } from '../check/check';
import { readBank } from './bank';
import { readInvoices } from './invoice';
import { readOrders } from './order';
import { headings, parseTable } from './table';

export interface Problem {
  file: string;
  reason: string;
}
export interface Read extends Papers {
  problems: Problem[];
  /** How many files became something. */
  used: number;
}
/** A zip can say it is small and unpack into gigabytes. */
const MOST = 400 * 1024 * 1024;

/** UTF-8 when it is valid, and otherwise the old encoding that many Brazilian programs still write. */
export function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function readFiles(files: { name: string; bytes: Uint8Array }[]): Read {
  const result: Read = { invoices: [], cancelled: [], orders: [], movements: [], problems: [], used: 0 };
  const queue = [...files];
  let unpacked = 0;
  for (let one = queue.shift(); one; one = queue.shift()) {
    const { name, bytes } = one;
    try {
      if (bytes[0] === 0x50 && bytes[1] === 0x4b && /\.zip$/i.test(name)) {
        const inside = unzipSync(bytes, {
          filter: (entry) => {
            unpacked += entry.originalSize;
            if (unpacked > MOST) throw new Error(t('The zip is too big', 'O zip é grande demais'));
            return /\.(xml|csv|txt|ofx)$/i.test(entry.name);
          },
        });
        for (const [inner, data] of Object.entries(inside)) queue.push({ name: `${name}/${inner}`, bytes: data });
        continue;
      }
      readText(name, decode(bytes), result);
      result.used++;
    } catch (error) {
      result.problems.push({ file: name, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
}

function readText(name: string, source: string, into: Read): void {
  if (/<OFX>/i.test(source.slice(0, 4000))) into.movements.push(...readBank(source, name));
  else if (/^\s*(\uFEFF)?\s*</.test(source)) {
    const { invoices, cancelled } = readInvoices(source, name);
    into.invoices.push(...invoices);
    into.cancelled.push(...cancelled);
  } else {
    const rows = parseTable(source.slice(0, 20_000));
    const order = headings(rows, { quantity: ['quantity', 'qty', 'quantidade', 'qtd', 'qtde', 'quant'] }, ['quantity']);
    if (order) into.orders.push(...readOrders(source, name));
    else into.movements.push(...readBank(source, name));
  }
}
