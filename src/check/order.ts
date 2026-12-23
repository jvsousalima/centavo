import type { Invoice, InvoiceItem } from '../read/invoice';
import type { OrderLine } from '../read/order';
import { simple } from '../read/table';
import { add, compare, multiply, subtract, toCents, ZERO, type Decimal } from '../tax/decimal';
import { reais, short, unitPrice, type Finding } from './finding';

interface Taken {
  line: OrderLine;
  received: Decimal;
  by: { invoice: Invoice; item: InvoiceItem }[];
}

const alike = (a: string, b: string): number => {
  const [one, two] = [a, b].map((name) => new Set(simple(name).split(' ').filter((word) => word.length > 1)));
  const both = [...one!].filter((word) => two!.has(word)).length;
  return both / Math.max(1, Math.min(one!.size, two!.size) || 1);
};

/** Compares what was ordered with what was billed, item by item, across every invoice of the order. */
export function checkOrders(purchases: Invoice[], orders: OrderLine[]): Finding[] {
  if (!orders.length) return [];
  const lines: Taken[] = orders.map((line) => ({ line, received: ZERO, by: [] }));
  const suppliers = new Set(orders.map((line) => line.supplier).filter(Boolean));
  const found: Finding[] = [];

  for (const invoice of [...purchases].sort((a, b) => a.date.localeCompare(b.date))) {
    // A return or an adjustment isn't a delivery.
    if (invoice.purpose !== '1') continue;
    const extra: InvoiceItem[] = [];
    for (const item of invoice.items) {
      const taken = findLine(lines, invoice, item);
      if (!taken) {
        extra.push(item);
        continue;
      }
      const { line } = taken;
      const before = taken.received;
      taken.received = add(taken.received, item.quantity);
      taken.by.push({ invoice, item });
      const about = { about: 'order' as const, invoices: [invoice.key], who: invoice.seller.name };

      const costlier = toCents(multiply(item.quantity, subtract(item.price, line.price)));
      if (costlier !== 0) {
        found.push({
          ...about,
          level: costlier > 0 ? 'wrong' : 'note',
          title: `${item.name} cost ${costlier > 0 ? 'more' : 'less'} than ordered`,
          money: Math.abs(costlier),
          values: [
            { from: 'order', label: `Order ${line.order}, each`, value: unitPrice(line.price) },
            { from: 'invoice', label: `Invoice ${invoice.number}, each`, value: unitPrice(item.price) },
          ],
          todo: costlier > 0 ? `Ask the supplier for ${reais(costlier)} back or for the order that agreed to this price.` : 'Nothing to do, unless the price was a mistake.',
        });
      }
      const over = subtract(taken.received, line.quantity);
      const now = compare(over, item.quantity) > 0 ? item.quantity : over;
      if (compare(now, ZERO) > 0) {
        found.push({
          ...about,
          level: 'wrong',
          title: compare(before, line.quantity) >= 0 ? `${item.name} was billed again after the order was complete` : `More ${item.name} was billed than ordered`,
          money: toCents(multiply(now, item.price)),
          invoices: taken.by.map((one) => one.invoice.key),
          values: [
            { from: 'order', label: `Order ${line.order}`, value: `${short(line.quantity)} ${line.unit ?? item.unit}`.trim() },
            ...taken.by.map((one) => ({ from: 'invoice' as const, label: `Invoice ${one.invoice.number}`, value: `${short(one.item.quantity)} ${one.item.unit}` })),
          ],
          todo: 'Check what arrived. If it is only on paper, ask for a credit.',
        });
      }
    }
    // An invoice of a supplier with no orders at all, such as the energy bill, isn't a mistake.
    if (extra.length && (suppliers.has(invoice.seller.id) || extra.length < invoice.items.length)) {
      const money = extra.reduce((sum, item) => sum + item.cost, 0);
      found.push({
        about: 'order',
        level: 'wrong',
        title: extra.length === 1 ? `Nobody ordered ${extra[0]!.name}` : `Nobody ordered ${extra.length} items of invoice ${invoice.number}`,
        money,
        invoices: [invoice.key],
        who: invoice.seller.name,
        values: extra.slice(0, 5).map((item) => ({ from: 'invoice' as const, label: `Invoice ${invoice.number}, ${item.name}`, value: `${short(item.quantity)} ${item.unit}, ${reais(item.cost)}` })),
        todo: 'Find out who asked for it before paying.',
      });
    }
  }

  for (const { line, received, by } of lines) {
    const left = subtract(line.quantity, received);
    if (compare(left, ZERO) <= 0) continue;
    found.push({
      about: 'order',
      level: 'note',
      title: by.length ? `Part of ${line.name || line.code} hasn't been billed yet` : `${line.name || line.code} hasn't been billed yet`,
      money: toCents(multiply(left, line.price)),
      invoices: by.map((one) => one.invoice.key),
      who: line.supplierName ?? by[0]?.invoice.seller.name ?? line.supplier ?? '',
      values: [
        { from: 'order', label: `Order ${line.order}`, value: `${short(line.quantity)} ${line.unit ?? ''}`.trim() },
        { from: 'invoice', label: 'Billed so far', value: short(received) },
      ],
      todo: 'Ask the supplier when the rest comes.',
    });
  }
  return found;
}

function findLine(lines: Taken[], invoice: Invoice, item: InvoiceItem): Taken | undefined {
  const from = lines.filter(({ line }) => (!line.supplier || line.supplier === invoice.seller.id) && (item.order ? simple(line.order) === simple(item.order) : Boolean(line.supplier)));
  if (item.order && item.orderLine) {
    const exact = from.find(({ line }) => line.line !== undefined && Number(line.line) === Number(item.orderLine));
    if (exact) return exact;
  }
  const code = from.filter(({ line }) => line.code && simple(line.code) === simple(item.code));
  const pool = code.length ? code : from.filter(({ line }) => alike(line.name, item.name) >= 0.7).sort((a, b) => alike(b.line.name, item.name) - alike(a.line.name, item.name));
  // The same product in two orders: the first one that still waits for something takes it.
  return pool.find(({ line, received }) => compare(received, line.quantity) < 0) ?? pool[0];
}
