import { t } from '../language';
import type { Movement } from '../read/bank';
import type { Invoice } from '../read/invoice';
import type { OrderLine } from '../read/order';
import { simple } from '../read/table';
import { reais, type Finding } from './finding';
import { checkInvoice } from './invoice';
import { checkOrders } from './order';
import { settle } from './settle';
import { yearOf, type Year } from './year';

export interface Papers {
  invoices: Invoice[];
  cancelled: string[];
  orders: OrderLine[];
  movements: Movement[];
}
export interface Result {
  company: { id: string; name: string } | null;
  findings: Finding[];
  years: Year[];
  counts: { purchases: number; sales: number; orders: number; movements: number; matched: number; payments: number };
}

/** The company of the files is the one that is on most of the invoices. Branches share the first 8 digits. */
export function companyOf(invoices: Invoice[]): { id: string; name: string } | null {
  const seen = new Map<string, { id: string; name: string; times: number }>();
  for (const invoice of invoices) {
    for (const { id, name } of [invoice.seller, invoice.buyer]) {
      if (!id) continue;
      const one = seen.get(id.slice(0, 8)) ?? { id, name, times: 0 };
      one.times++;
      seen.set(id.slice(0, 8), one);
    }
  }
  const [first] = [...seen.values()].sort((a, b) => b.times - a.times);
  return first ? { id: first.id, name: first.name } : null;
}

export function check(papers: Papers, companyId?: string): Result {
  // The same file twice is one invoice, and the same movement in two statements is one movement.
  const invoices = [...new Map(papers.invoices.map((invoice) => [invoice.key || `${invoice.file}/${invoice.number}`, invoice])).values()];
  const movements = [...new Map(papers.movements.map((one) => [one.id, one])).values()];
  const cancelled = new Set(papers.cancelled);
  const company = companyId ? { id: companyId, name: invoices.flatMap((one) => [one.seller, one.buyer]).find((one) => one.id === companyId)?.name ?? companyId } : companyOf(invoices);
  const ours = (id: string): boolean => company !== null && id.slice(0, 8) === company.id.slice(0, 8);
  const sales = invoices.filter((invoice) => ours(invoice.seller.id));
  const purchases = invoices.filter((invoice) => !ours(invoice.seller.id) && ours(invoice.buyer.id));
  const others = invoices.filter((invoice) => !ours(invoice.seller.id) && !ours(invoice.buyer.id));
  const valid = (list: Invoice[]) => list.filter((invoice) => !cancelled.has(invoice.key));

  const findings: Finding[] = invoices.filter((invoice) => !cancelled.has(invoice.key)).flatMap(checkInvoice);
  for (const invoice of others) {
    findings.push({
      level: 'wrong',
      about: 'invoice',
      title: t(`Invoice ${invoice.number} is for another company`, `A nota ${invoice.number} é de outra empresa`),
      money: invoice.total,
      invoices: [invoice.key],
      who: invoice.seller.name,
      values: [{ from: 'invoice', label: t('Issued to', 'Emitida para'), value: `${invoice.buyer.name || t('nobody', 'ninguém')} ${invoice.buyer.id}`.trim() }],
      todo: t("Don't pay it. If the purchase was yours, ask for an invoice in the right name.", 'Não pague. Se a compra foi sua, peça uma nota no nome certo.'),
    });
  }
  findings.push(...sameTwice(valid(purchases)), ...checkOrders(valid(purchases), papers.orders));
  const out = settle(purchases, movements, cancelled, 'purchases');
  const back = settle(sales, movements, cancelled, 'sales');
  findings.push(...out.findings, ...back.findings);

  const rank = { wrong: 0, ask: 1, note: 2 };
  findings.sort((a, b) => rank[a.level] - rank[b.level] || b.money - a.money);
  const years = [...new Set([...invoices, ...movements].map((one) => one.date.slice(0, 4)))].sort().reverse();
  return {
    company,
    findings,
    years: years.map((year) => yearOf(year, valid(purchases), valid(sales), movements, out.paid)),
    counts: {
      purchases: purchases.length,
      sales: sales.length,
      orders: new Set(papers.orders.map((line) => line.order)).size,
      movements: movements.length,
      matched: out.matching.links.length + back.matching.links.length,
      payments: out.matching.links.length + out.matching.questions.length + out.matching.unknown.length + back.matching.links.length + back.matching.questions.length + back.matching.unknown.length,
    },
  };
}

/** Two invoices with other numbers and the same things, close in time: maybe the same delivery billed twice. */
function sameTwice(purchases: Invoice[]): Finding[] {
  const found: Finding[] = [];
  const seen = new Map<string, Invoice>();
  for (const invoice of [...purchases].sort((a, b) => a.date.localeCompare(b.date))) {
    if (invoice.purpose !== '1') continue;
    const key = [invoice.seller.id, invoice.total, ...invoice.items.map((item) => `${simple(item.name)}/${item.value}`).sort()].join('|');
    const before = seen.get(key);
    seen.set(key, invoice);
    if (!before || Date.parse(invoice.date) - Date.parse(before.date) > 10 * 86_400_000) continue;
    found.push({
      level: 'ask',
      about: 'invoice',
      title: t(`Invoices ${before.number} and ${invoice.number} are for the same things`, `As notas ${before.number} e ${invoice.number} são das mesmas coisas`),
      money: invoice.total,
      invoices: [before.key, invoice.key],
      who: invoice.seller.name,
      values: [before, invoice].map((one) => ({ from: 'invoice' as const, label: t(`Invoice ${one.number}, ${one.date}`, `Nota ${one.number}, ${one.date.split('-').reverse().join('/')}`), value: reais(one.total) })),
      todo: t('Check that there were two deliveries.', 'Confira se foram duas entregas.'),
    });
  }
  return found;
}
