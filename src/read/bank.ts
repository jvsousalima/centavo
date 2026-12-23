import { t } from '../language';
import { toCents } from '../tax/decimal';
import { amount, day, headings, parseTable } from './table';

export interface Movement {
  /** The bank's own number when it has one, so the same movement in two files counts once. */
  id: string;
  date: string;
  /** In cents. Negative is money that left the account. */
  value: number;
  text: string;
  file: string;
}

const NAMES = {
  date: ['date', 'data', 'data lancamento', 'data do lancamento', 'data mov', 'data movimento', 'dt'],
  text: ['description', 'memo', 'details', 'historico', 'descricao', 'lancamento', 'detalhes', 'complemento'],
  value: ['amount', 'value', 'valor', 'valor r'],
  out: ['debit', 'debito', 'saida', 'saidas', 'debito r'],
  in: ['credit', 'credito', 'entrada', 'entradas', 'credito r'],
  id: ['id', 'identificador', 'document', 'documento', 'numero do documento', 'n documento'],
};

export function readBank(source: string, file: string): Movement[] {
  return /<OFX>/i.test(source) ? readOfx(source, file) : readCsv(source, file);
}

/** OFX comes in two kinds: with closing tags and, in most Brazilian banks, without them. */
function readOfx(source: string, file: string): Movement[] {
  const account = /<ACCTID>\s*([^<\r\n]+)/i.exec(source)?.[1]?.trim() ?? '';
  return [...source.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|$)/gi)].map(([, one], i) => {
    const field = (name: string): string => new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(one!)?.[1]?.trim() ?? '';
    const date = day(field('DTPOSTED'));
    const value = amount(field('TRNAMT'));
    if (!date || !value) throw new Error(t(`Movement ${i + 1} has no date or no amount`, `O movimento ${i + 1} está sem data ou sem valor`));
    const words = [field('NAME'), field('MEMO')].filter((text, k, both) => text && both.indexOf(text) === k).join(' ');
    return { id: `${account}/${field('FITID') || `${file}#${i + 1}`}/${date}/${toCents(value)}`, date, value: toCents(value), text: words.replace(/&amp;/g, '&'), file };
  });
}

function readCsv(source: string, file: string): Movement[] {
  const rows = parseTable(source);
  const found = headings(rows, NAMES, ['date', 'value']) ?? headings(rows, NAMES, ['date', 'out', 'in']);
  if (!found) throw new Error(t('The bank statement needs columns for the date and the amount', 'O extrato precisa de colunas para a data e o valor'));
  const { start, column } = found;
  return rows.slice(start).flatMap((cells, i): Movement[] => {
    const cell = (key: keyof typeof NAMES): string => (column[key] === undefined ? '' : (cells[column[key]] ?? ''));
    const date = day(cell('date'));
    const whole = amount(cell('value'));
    const out = amount(cell('out'));
    const value = whole ? toCents(whole) : out && toCents(out) ? -Math.abs(toCents(out)) : toCents(amount(cell('in')) ?? { n: 0n, s: 0 });
    // Rows without a date or an amount are balances and titles.
    if (!date || !value) return [];
    return [{ id: `${file}#${start + i + 1}`, date, value, text: cell('text'), file }];
  });
}
