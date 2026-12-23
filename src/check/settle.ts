import type { Movement } from '../read/bank';
import type { Invoice } from '../read/invoice';
import { count, reais, type Finding } from './finding';
import { matchPayments, numbersIn, recognizer, type Due, type Matching, type Payment } from './payments';

export interface Settled {
  findings: Finding[];
  matching: Matching;
  /** How much of each invoice is settled, in cents, by key. */
  paid: Map<string, number>;
}

/** The installments of an invoice, or its total when it has none. */
export function duesOf(invoice: Invoice, side: 'seller' | 'buyer'): Due[] {
  const other = invoice[side];
  const list = invoice.installments.length ? invoice.installments : [{ number: '1', due: invoice.date, value: invoice.total }];
  return list.map((one, i) => ({
    id: `${invoice.key}/${i + 1}`,
    invoice: invoice.key,
    number: invoice.number,
    supplier: other.id,
    name: other.name,
    issued: invoice.date,
    due: one.due,
    value: one.value,
  }));
}
const day = (date: string): string => `${Number(date.slice(8))} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`;
const days = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** Crosses invoices with one side of the statement: money that left for purchases, money that came in for sales. */
export function settle(invoices: Invoice[], movements: Movement[], cancelled: Set<string>, side: 'purchases' | 'sales'): Settled {
  const buying = side === 'purchases';
  const normal = invoices.filter((invoice) => invoice.purpose === '1' && !cancelled.has(invoice.key));
  const byKey = new Map(invoices.map((invoice) => [invoice.key, invoice]));
  const party = (invoice: Invoice) => (buying ? invoice.seller : invoice.buyer).name;
  const dues = normal.flatMap((invoice) => duesOf(invoice, buying ? 'seller' : 'buyer'));
  const all = new Map(dues.map((due) => [due.id, due]));
  const keyOf = (id: string): string => id.slice(0, id.lastIndexOf('/'));
  const payments: Payment[] = movements.filter((one) => (buying ? one.value < 0 : one.value > 0)).map((one) => ({ id: one.id, date: one.date, value: Math.abs(one.value), text: one.text }));
  const byPayment = new Map(payments.map((payment) => [payment.id, payment]));
  const matching = matchPayments(payments, dues);
  const recognize = recognizer(dues);
  const last = movements.reduce((latest, one) => (one.date > latest ? one.date : latest), '');
  const findings: Finding[] = [];
  const paid = new Map<string, number>();
  const bank = (payment: Payment) => ({ from: 'bank' as const, label: `${day(payment.date)}, ${payment.text || 'no text'}`, value: reais(payment.value) });
  const bill = (due: Due) => ({ from: 'invoice' as const, label: `Invoice ${due.number}, due ${day(due.due)}`, value: reais(due.value) });

  for (const link of matching.links) {
    const list = link.dues.map((id) => all.get(id)!);
    const payment = byPayment.get(link.payment)!;
    for (const due of list) paid.set(keyOf(due.id), (paid.get(keyOf(due.id)) ?? 0) + due.value);
    const about = { about: 'payment' as const, invoices: [...new Set(list.map((due) => keyOf(due.id)))], who: list[0]!.name };
    if (link.withheld > 0) {
      findings.push({
        ...about,
        level: 'note',
        title: `${reais(link.withheld)} was kept from ${list.length > 1 ? 'invoices' : 'invoice'} ${list.map((due) => due.number).join(', ')}`,
        money: link.withheld,
        values: [...list.map(bill), bank(payment)],
        todo: buying ? 'Check that this tax was paid to the government.' : 'Keep the proof: this tax counts as already paid.',
      });
    }
    const late = Math.max(...list.map((due) => days(due.due, payment.date)));
    // A due date on a weekend moves to Monday.
    if (late > 3 && list.some((due) => byKey.get(keyOf(due.id))!.installments.length)) {
      findings.push({
        ...about,
        level: 'note',
        title: buying ? `Invoice ${list[0]!.number} was paid ${count(late, 'day')} late` : `${list[0]!.name} paid ${count(late, 'day')} late`,
        money: 0,
        values: [...list.map(bill), bank(payment)],
        todo: buying ? 'See whether interest was charged.' : 'Nothing to do, unless it keeps happening.',
      });
    }
  }

  const spent = new Set<string>();
  for (const invoice of invoices) {
    if (!cancelled.has(invoice.key)) continue;
    const { links } = matchPayments(payments.filter((payment) => matching.unknown.includes(payment.id) && !spent.has(payment.id)), duesOf(invoice, buying ? 'seller' : 'buyer'));
    const payment = links.length ? byPayment.get(links[0]!.payment) : undefined;
    for (const link of links) spent.add(link.payment);
    findings.push({
      level: payment ? 'wrong' : 'note',
      about: 'invoice',
      title: payment && buying ? `Invoice ${invoice.number} was cancelled and still paid` : `Invoice ${invoice.number} was cancelled`,
      money: payment ? payment.value : 0,
      invoices: [invoice.key],
      who: party(invoice),
      values: [{ from: 'invoice', label: 'Cancelled by the seller', value: reais(invoice.total) }, ...(payment ? [bank(payment)] : [])],
      todo: payment ? (buying ? 'Ask for the money back or for the invoice that replaced it.' : 'Give the money back or issue the invoice again.') : 'It is left out of every sum.',
    });
  }

  const disputed = new Set<string>();
  const twice = (payment: Payment, due: Due) =>
    findings.push({
      level: 'wrong',
      about: 'payment',
      title: buying ? `Invoice ${due.number} may have been paid twice` : `${due.name} may have paid invoice ${due.number} twice`,
      money: payment.value,
      invoices: [keyOf(due.id)],
      who: due.name,
      values: [bill(due), ...payments.filter((other) => other.value === payment.value && days(due.issued, other.date) >= 0 && recognize(other.text)?.has(due.supplier)).map(bank)],
      todo: buying ? 'Ask the supplier for the money back or for a credit.' : 'Give it back or keep it as a credit.',
    });

  for (const { payment: id, options } of matching.questions) {
    const payment = byPayment.get(id)!;
    const only = options.length === 1 && options[0]!.length === 1 ? all.get(options[0]![0]!) : undefined;
    const rivals = only ? matching.questions.filter((other) => other.options.length === 1 && other.options[0]!.join() === only.id) : [];
    if (only && rivals.length > 1 && recognize(payment.text)?.has(only.supplier)) {
      // Two payments for one invoice: one of them settles it and the other is too much.
      if (disputed.has(only.id)) continue;
      disputed.add(only.id);
      paid.set(keyOf(only.id), (paid.get(keyOf(only.id)) ?? 0) + only.value);
      twice(payment, only);
      continue;
    }
    const lists = options.map((option) => option.map((due) => all.get(due)!));
    findings.push({
      level: 'ask',
      about: 'payment',
      title: options.length === 1 ? `Is this payment for invoice ${lists[0]!.map((due) => due.number).join(' and ')}?` : `${reais(payment.value)} fits ${count(options.length, 'invoice')}. Which one is it?`,
      money: payment.value,
      invoices: [...new Set(options.flat().map(keyOf))],
      who: new Set(lists.flat().map((due) => due.name)).size === 1 ? lists[0]![0]!.name : '',
      values: [bank(payment), ...lists.map((list) => ({ from: 'invoice' as const, label: `${list.map((due) => `${due.name}, ${due.number}`).join(' and ')}, due ${day(list[0]!.due)}`, value: reais(list.reduce((sum, due) => sum + due.value, 0)) }))],
      todo: 'Look at the receipt and write the number of the invoice in the payment next time.',
    });
  }

  const asked = new Set(matching.questions.flatMap((question) => question.options.flat()));
  const wrongAmount = new Set<string>();
  const strangers: Payment[] = [];
  for (const id of matching.unknown) {
    if (spent.has(id)) continue;
    const payment = byPayment.get(id)!;
    const who = recognize(payment.text);
    const theirs = who ? dues.filter((due) => who.has(due.supplier) && due.issued <= payment.date) : [];
    const linked = matching.links.find((link) => link.dues.length === 1 && theirs.some((due) => due.id === link.dues[0]) && byPayment.get(link.payment)!.value === payment.value);
    if (linked) {
      twice(payment, all.get(linked.dues[0]!)!);
      continue;
    }
    const numbers = numbersIn(payment.text);
    const waiting = theirs.filter((due) => matching.unpaid.includes(due.id) && !asked.has(due.id) && !wrongAmount.has(due.id));
    const named = waiting.filter((due) => numbers.has(due.number.replace(/^0+/, '')));
    const near = waiting.filter((due) => Math.abs(due.value - payment.value) <= due.value * 0.1);
    const due = named.length === 1 ? named[0]! : near.length === 1 ? near[0]! : undefined;
    if (due) {
      const more = payment.value - due.value;
      wrongAmount.add(due.id);
      paid.set(keyOf(due.id), (paid.get(keyOf(due.id)) ?? 0) + Math.min(payment.value, due.value));
      findings.push({
        level: 'wrong',
        about: 'payment',
        title: buying ? `Invoice ${due.number} was paid ${reais(Math.abs(more))} ${more > 0 ? 'above' : 'below'} its value` : `${due.name} paid ${reais(Math.abs(more))} ${more > 0 ? 'above' : 'below'} invoice ${due.number}`,
        money: Math.abs(more),
        invoices: [keyOf(due.id)],
        who: due.name,
        values: [bill(due), bank(payment)],
        todo: more > 0 === buying ? 'If it is not interest, ask for it back.' : 'If there was no discount, this is still owed.',
      });
    } else if (who && theirs.length) {
      findings.push({
        level: 'wrong',
        about: 'payment',
        title: buying ? `A payment to ${theirs[0]!.name} has no invoice` : `Money from ${theirs[0]!.name} has no invoice`,
        money: payment.value,
        invoices: [],
        who: theirs[0]!.name,
        values: [bank(payment)],
        todo: buying ? 'Ask the supplier for the invoice. Without it there is no credit and no proof.' : 'See whether an invoice was left to issue.',
      });
    } else strangers.push(payment);
  }
  if (strangers.length) {
    // Wages, rent and bank fees never have one of these invoices, so they are one note and not many alarms.
    findings.push({
      level: 'note',
      about: 'payment',
      title: buying ? `${count(strangers.length, 'payment')} of the statement ${strangers.length === 1 ? 'has' : 'have'} no invoice here` : `${count(strangers.length, 'deposit')} of the statement ${strangers.length === 1 ? 'has' : 'have'} no invoice here`,
      money: strangers.reduce((sum, one) => sum + one.value, 0),
      invoices: [],
      who: '',
      values: strangers.sort((a, b) => b.value - a.value).slice(0, 8).map(bank),
      todo: 'Wages, rent and fees are normal here. Look for purchases among them.',
    });
  }

  if (last) {
    for (const id of matching.unpaid) {
      const due = all.get(id)!;
      if (disputed.has(id) || wrongAmount.has(id) || asked.has(id) || due.due >= last) continue;
      findings.push({
        level: 'wrong',
        about: 'payment',
        title: buying ? `Invoice ${due.number} was due and isn't on the statement` : `${due.name} hasn't paid invoice ${due.number}`,
        money: due.value,
        invoices: [keyOf(id)],
        who: due.name,
        values: [bill(due), { from: 'bank', label: `Statement until ${day(last)}`, value: 'nothing' }],
        todo: buying ? 'Pay it, or find out whether another account did.' : 'Send a reminder.',
      });
    }
  }
  return { findings, matching, paid };
}
