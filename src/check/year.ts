import { t } from '../language';
import type { Movement } from '../read/bank';
import type { Invoice } from '../read/invoice';
import { toCents } from '../tax/decimal';

export interface Sums {
  bought: number;
  sold: number;
  paid: number;
  received: number;
  /** Shown on the invoices of purchases: what may come back as a credit. */
  cbsIn: number;
  ibsIn: number;
  /** Shown on the invoices of sales: what may be owed. */
  cbsOut: number;
  ibsOut: number;
}
export interface Year {
  year: string;
  months: (Sums & { month: string })[];
  total: Sums;
  suppliers: { id: string; name: string; invoices: number; bought: number; settled: number }[];
}
const none = (): Sums => ({ bought: 0, sold: 0, paid: 0, received: 0, cbsIn: 0, ibsIn: 0, cbsOut: 0, ibsOut: 0 });

/** The yearly statement: what the invoices and the bank say, month by month. */
export function yearOf(year: string, purchases: Invoice[], sales: Invoice[], movements: Movement[], paid: Map<string, number>): Year {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, '0')}`, ...none() }));
  const at = (date: string) => (date.startsWith(year) ? months[Number(date.slice(5, 7)) - 1] : undefined);
  const suppliers = new Map<string, Year['suppliers'][number]>();

  const count = (invoice: Invoice, selling: boolean) => {
    const month = at(invoice.date);
    if (!month) return;
    // A return takes back what the first invoice added.
    const sign = invoice.purpose === '4' ? -1 : 1;
    const taxes = invoice.items.flatMap((item) => item.tax?.values ?? []);
    const cbs = sign * taxes.reduce((sum, one) => sum + toCents(one.parts.cbs.value), 0);
    const ibs = sign * taxes.reduce((sum, one) => sum + toCents(one.ibs), 0);
    month[selling ? 'sold' : 'bought'] += sign * invoice.total;
    month[selling ? 'cbsOut' : 'cbsIn'] += cbs;
    month[selling ? 'ibsOut' : 'ibsIn'] += ibs;
    if (selling) return;
    const one = suppliers.get(invoice.seller.id) ?? { id: invoice.seller.id, name: invoice.seller.name, invoices: 0, bought: 0, settled: 0 };
    one.invoices++;
    one.bought += sign * invoice.total;
    one.settled += paid.get(invoice.key) ?? 0;
    suppliers.set(invoice.seller.id, one);
  };
  for (const invoice of purchases) count(invoice, false);
  for (const invoice of sales) count(invoice, true);
  for (const { date, value } of movements) {
    const month = at(date);
    if (month) month[value < 0 ? 'paid' : 'received'] += Math.abs(value);
  }
  const total = none();
  for (const month of months) for (const key of Object.keys(total) as (keyof Sums)[]) total[key] += month[key];
  return { year, months, total, suppliers: [...suppliers.values()].sort((a, b) => b.bought - a.bought) };
}

/** With semicolons and decimal commas, which is what a spreadsheet in Brazil opens right. */
export function yearCsv({ months, total, suppliers }: Year): string {
  const money = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');
  const cell = (text: string): string => {
    // A name that begins like a formula would run in the spreadsheet.
    const safe = /^[=+\-@\t]/.test(text) ? `'${text}` : text;
    return /[;"\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const row = (name: string, sums: Sums) => [name, sums.bought, sums.sold, sums.paid, sums.received, sums.cbsIn, sums.ibsIn, sums.cbsOut, sums.ibsOut].map((value) => (typeof value === 'number' ? money(value) : value)).join(';');
  return [
    t('Month;Bought;Sold;Paid;Received;CBS on purchases;IBS on purchases;CBS on sales;IBS on sales', 'Mês;Comprado;Vendido;Pago;Recebido;CBS nas compras;IBS nas compras;CBS nas vendas;IBS nas vendas'),
    ...months.map((month) => row(month.month, month)),
    row(t('Year', 'Ano'), total),
    '',
    t('Supplier;CNPJ;Invoices;Bought;Matched to a payment', 'Fornecedor;CNPJ;Notas;Comprado;Ligado a um pagamento'),
    ...suppliers.map((one) => [cell(one.name), `'${one.id}`, one.invoices, money(one.bought), money(one.settled)].join(';')),
  ].join('\r\n');
}
