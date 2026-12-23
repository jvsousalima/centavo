import { t } from '../language';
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
const day = (date: string): string =>
  t(`${Number(date.slice(8))} ${'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[Number(date.slice(5, 7)) - 1]} ${date.slice(0, 4)}`, date.split('-').reverse().join('/'));
/** "1 and 2" or "1 e 2". */
const both = (parts: string[]): string => parts.join(t(' and ', ' e '));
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
  const bank = (payment: Payment) => ({ from: 'bank' as const, label: `${day(payment.date)}, ${payment.text || t('no text', 'sem texto')}`, value: reais(payment.value) });
  const bill = (due: Due) => ({ from: 'invoice' as const, label: t(`Invoice ${due.number}, due ${day(due.due)}`, `Nota ${due.number}, vence em ${day(due.due)}`), value: reais(due.value) });

  for (const link of matching.links) {
    const list = link.dues.map((id) => all.get(id)!);
    const payment = byPayment.get(link.payment)!;
    for (const due of list) paid.set(keyOf(due.id), (paid.get(keyOf(due.id)) ?? 0) + due.value);
    const about = { about: 'payment' as const, invoices: [...new Set(list.map((due) => keyOf(due.id)))], who: list[0]!.name };
    if (link.withheld > 0) {
      findings.push({
        ...about,
        level: 'note',
        title: t(
          `${reais(link.withheld)} was kept from ${list.length > 1 ? 'invoices' : 'invoice'} ${list.map((due) => due.number).join(', ')}`,
          `${reais(link.withheld)} ${list.length > 1 ? 'retidos das notas' : 'retidos da nota'} ${list.map((due) => due.number).join(', ')}`,
        ),
        money: link.withheld,
        values: [...list.map(bill), bank(payment)],
        todo: buying ? t('Check that this tax was paid to the government.', 'Confira se esse imposto foi recolhido ao governo.') : t('Keep the proof: this tax counts as already paid.', 'Guarde o comprovante: esse imposto conta como já pago.'),
      });
    }
    const late = Math.max(...list.map((due) => days(due.due, payment.date)));
    // A due date on a weekend moves to Monday.
    if (late > 3 && list.some((due) => byKey.get(keyOf(due.id))!.installments.length)) {
      findings.push({
        ...about,
        level: 'note',
        title: buying
          ? t(`Invoice ${list[0]!.number} was paid ${count(late, 'day')} late`, `A nota ${list[0]!.number} foi paga com ${count(late, 'dia')} de atraso`)
          : t(`${list[0]!.name} paid ${count(late, 'day')} late`, `${list[0]!.name} pagou com ${count(late, 'dia')} de atraso`),
        money: 0,
        values: [...list.map(bill), bank(payment)],
        todo: buying ? t('See whether interest was charged.', 'Veja se cobraram juros.') : t('Nothing to do, unless it keeps happening.', 'Nada a fazer, a não ser que continue acontecendo.'),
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
      title: payment && buying
        ? t(`Invoice ${invoice.number} was cancelled and still paid`, `A nota ${invoice.number} foi cancelada e paga mesmo assim`)
        : t(`Invoice ${invoice.number} was cancelled`, `A nota ${invoice.number} foi cancelada`),
      money: payment ? payment.value : 0,
      invoices: [invoice.key],
      who: party(invoice),
      values: [{ from: 'invoice', label: t('Cancelled by the seller', 'Cancelada pelo vendedor'), value: reais(invoice.total) }, ...(payment ? [bank(payment)] : [])],
      todo: payment
        ? buying
          ? t('Ask for the money back or for the invoice that replaced it.', 'Peça o dinheiro de volta ou a nota que a substituiu.')
          : t('Give the money back or issue the invoice again.', 'Devolva o dinheiro ou emita a nota de novo.')
        : t('It is left out of every sum.', 'Ela fica fora de todas as somas.'),
    });
  }

  const disputed = new Set<string>();
  const twice = (payment: Payment, due: Due) =>
    findings.push({
      level: 'wrong',
      about: 'payment',
      title: buying
        ? t(`Invoice ${due.number} may have been paid twice`, `A nota ${due.number} pode ter sido paga duas vezes`)
        : t(`${due.name} may have paid invoice ${due.number} twice`, `${due.name} pode ter pagado a nota ${due.number} duas vezes`),
      money: payment.value,
      invoices: [keyOf(due.id)],
      who: due.name,
      values: [bill(due), ...payments.filter((other) => other.value === payment.value && days(due.issued, other.date) >= 0 && recognize(other.text)?.has(due.supplier)).map(bank)],
      todo: buying ? t('Ask the supplier for the money back or for a credit.', 'Peça ao fornecedor o dinheiro de volta ou um crédito.') : t('Give it back or keep it as a credit.', 'Devolva ou deixe como crédito.'),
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
      title:
        options.length === 1
          ? `${t('Is this payment for invoice', lists[0]!.length > 1 ? 'Este pagamento é das notas' : 'Este pagamento é da nota')} ${both(lists[0]!.map((due) => due.number))}?`
          : t(`${reais(payment.value)} fits ${count(options.length, 'invoice')}. Which one is it?`, `${reais(payment.value)} serve em ${count(options.length, 'nota')}. Qual delas é?`),
      money: payment.value,
      invoices: [...new Set(options.flat().map(keyOf))],
      who: new Set(lists.flat().map((due) => due.name)).size === 1 ? lists[0]![0]!.name : '',
      values: [bank(payment), ...lists.map((list) => ({ from: 'invoice' as const, label: `${both(list.map((due) => `${due.name}, ${due.number}`))}, ${t('due', 'vence em')} ${day(list[0]!.due)}`, value: reais(list.reduce((sum, due) => sum + due.value, 0)) }))],
      todo: t('Look at the receipt and write the number of the invoice in the payment next time.', 'Olhe o comprovante e, da próxima vez, escreva o número da nota no pagamento.'),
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
        title: buying
          ? t(`Invoice ${due.number} was paid ${reais(Math.abs(more))} ${more > 0 ? 'above' : 'below'} its value`, `A nota ${due.number} foi paga com ${reais(Math.abs(more))} a ${more > 0 ? 'mais' : 'menos'}`)
          : t(`${due.name} paid ${reais(Math.abs(more))} ${more > 0 ? 'above' : 'below'} invoice ${due.number}`, `${due.name} pagou ${reais(Math.abs(more))} a ${more > 0 ? 'mais' : 'menos'} na nota ${due.number}`),
        money: Math.abs(more),
        invoices: [keyOf(due.id)],
        who: due.name,
        values: [bill(due), bank(payment)],
        todo: more > 0 === buying ? t('If it is not interest, ask for it back.', 'Se não forem juros, peça de volta.') : t('If there was no discount, this is still owed.', 'Se não houve desconto, isso ainda é devido.'),
      });
    } else if (who && theirs.length) {
      findings.push({
        level: 'wrong',
        about: 'payment',
        title: buying
          ? t(`A payment to ${theirs[0]!.name} has no invoice`, `Um pagamento para ${theirs[0]!.name} está sem nota`)
          : t(`Money from ${theirs[0]!.name} has no invoice`, `Dinheiro de ${theirs[0]!.name} está sem nota`),
        money: payment.value,
        invoices: [],
        who: theirs[0]!.name,
        values: [bank(payment)],
        todo: buying
          ? t('Ask the supplier for the invoice. Without it there is no credit and no proof.', 'Peça a nota ao fornecedor. Sem ela não há crédito nem prova.')
          : t('See whether an invoice was left to issue.', 'Veja se faltou emitir alguma nota.'),
      });
    } else strangers.push(payment);
  }
  if (strangers.length) {
    // Wages, rent and bank fees never have one of these invoices, so they are one note and not many alarms.
    findings.push({
      level: 'note',
      about: 'payment',
      title: t(
        `${count(strangers.length, buying ? 'payment' : 'deposit')} of the statement ${strangers.length === 1 ? 'has' : 'have'} no invoice here`,
        `${count(strangers.length, buying ? 'pagamento' : 'depósito')} do extrato ${strangers.length === 1 ? 'está' : 'estão'} sem nota aqui`,
      ),
      money: strangers.reduce((sum, one) => sum + one.value, 0),
      invoices: [],
      who: '',
      values: strangers.sort((a, b) => b.value - a.value).slice(0, 8).map(bank),
      todo: t('Wages, rent and fees are normal here. Look for purchases among them.', 'Salário, aluguel e tarifa são normais aqui. Procure compras entre eles.'),
    });
  }

  if (last) {
    for (const id of matching.unpaid) {
      const due = all.get(id)!;
      if (disputed.has(id) || wrongAmount.has(id) || asked.has(id) || due.due >= last) continue;
      findings.push({
        level: 'wrong',
        about: 'payment',
        title: buying
          ? t(`Invoice ${due.number} was due and isn't on the statement`, `A nota ${due.number} venceu e não está no extrato`)
          : t(`${due.name} hasn't paid invoice ${due.number}`, `${due.name} não pagou a nota ${due.number}`),
        money: due.value,
        invoices: [keyOf(id)],
        who: due.name,
        values: [bill(due), { from: 'bank', label: `${t('Statement until', 'Extrato até')} ${day(last)}`, value: t('nothing', 'nada') }],
        todo: buying ? t('Pay it, or find out whether another account did.', 'Pague, ou veja se saiu de outra conta.') : t('Send a reminder.', 'Mande um lembrete.'),
      });
    }
  }
  return { findings, matching, paid };
}
