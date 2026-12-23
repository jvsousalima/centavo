import { t } from '../language';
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
          title: t(`${item.name} cost ${costlier > 0 ? 'more' : 'less'} than ordered`, `${item.name}: custou ${costlier > 0 ? 'mais' : 'menos'} que no pedido`),
          money: Math.abs(costlier),
          values: [
            { from: 'order', label: t(`Order ${line.order}, each`, `Pedido ${line.order}, cada`), value: unitPrice(line.price) },
            { from: 'invoice', label: t(`Invoice ${invoice.number}, each`, `Nota ${invoice.number}, cada`), value: unitPrice(item.price) },
          ],
          todo: costlier > 0
            ? t(`Ask the supplier for ${reais(costlier)} back or for the order that agreed to this price.`, `Peça ao fornecedor ${reais(costlier)} de volta ou o pedido em que esse preço foi combinado.`)
            : t('Nothing to do, unless the price was a mistake.', 'Nada a fazer, a não ser que o preço seja um engano.'),
        });
      }
      const over = subtract(taken.received, line.quantity);
      const now = compare(over, item.quantity) > 0 ? item.quantity : over;
      if (compare(now, ZERO) > 0) {
        found.push({
          ...about,
          level: 'wrong',
          title:
            compare(before, line.quantity) >= 0
              ? t(`${item.name} was billed again after the order was complete`, `${item.name}: cobrado de novo depois do pedido completo`)
              : t(`More ${item.name} was billed than ordered`, `${item.name}: cobraram mais do que foi pedido`),
          money: toCents(multiply(now, item.price)),
          invoices: taken.by.map((one) => one.invoice.key),
          values: [
            { from: 'order', label: `${t('Order', 'Pedido')} ${line.order}`, value: `${short(line.quantity)} ${line.unit ?? item.unit}`.trim() },
            ...taken.by.map((one) => ({ from: 'invoice' as const, label: `${t('Invoice', 'Nota')} ${one.invoice.number}`, value: `${short(one.item.quantity)} ${one.item.unit}` })),
          ],
          todo: t('Check what arrived. If it is only on paper, ask for a credit.', 'Confira o que chegou. Se só existe no papel, peça um crédito.'),
        });
      }
    }
    // An invoice of a supplier with no orders at all, such as the energy bill, isn't a mistake.
    if (extra.length && (suppliers.has(invoice.seller.id) || extra.length < invoice.items.length)) {
      const money = extra.reduce((sum, item) => sum + item.cost, 0);
      found.push({
        about: 'order',
        level: 'wrong',
        title:
          extra.length === 1
            ? t(`Nobody ordered ${extra[0]!.name}`, `${extra[0]!.name}: ninguém pediu`)
            : t(`Nobody ordered ${extra.length} items of invoice ${invoice.number}`, `Ninguém pediu ${extra.length} itens da nota ${invoice.number}`),
        money,
        invoices: [invoice.key],
        who: invoice.seller.name,
        values: extra.slice(0, 5).map((item) => ({ from: 'invoice' as const, label: `${t('Invoice', 'Nota')} ${invoice.number}, ${item.name}`, value: `${short(item.quantity)} ${item.unit}, ${reais(item.cost)}` })),
        todo: t('Find out who asked for it before paying.', 'Descubra quem pediu antes de pagar.'),
      });
    }
  }

  for (const { line, received, by } of lines) {
    const left = subtract(line.quantity, received);
    if (compare(left, ZERO) <= 0) continue;
    found.push({
      about: 'order',
      level: 'note',
      title: by.length
        ? t(`Part of ${line.name || line.code} hasn't been billed yet`, `${line.name || line.code}: uma parte ainda não foi cobrada`)
        : t(`${line.name || line.code} hasn't been billed yet`, `${line.name || line.code}: ainda não foi cobrado`),
      money: toCents(multiply(left, line.price)),
      invoices: by.map((one) => one.invoice.key),
      who: line.supplierName ?? by[0]?.invoice.seller.name ?? line.supplier ?? '',
      values: [
        { from: 'order', label: `${t('Order', 'Pedido')} ${line.order}`, value: `${short(line.quantity)} ${line.unit ?? ''}`.trim() },
        { from: 'invoice', label: t('Billed so far', 'Cobrado até agora'), value: short(received) },
      ],
      todo: t('Ask the supplier when the rest comes.', 'Pergunte ao fornecedor quando chega o resto.'),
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
