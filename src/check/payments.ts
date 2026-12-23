import { simple } from '../read/table';

/**
 * Decides which invoice each payment settles. When two answers are equally good it says so and asks: a
 * wrong link hides an unpaid invoice, and a question costs a minute.
 */
export interface Due {
  id: string;
  /** What the installments of one invoice have in common. */
  invoice?: string;
  /** Number of the invoice. */
  number: string;
  /** CNPJ of the supplier. */
  supplier: string;
  name: string;
  issued: string;
  due: string;
  /** In cents. */
  value: number;
}
export interface Payment {
  id: string;
  date: string;
  /** In cents, positive. */
  value: number;
  text: string;
}
export type How = 'exact' | 'withheld' | 'together';
export interface Link {
  payment: string;
  dues: string[];
  how: How;
  /** Tax that the buyer kept to pay to the government itself, in cents. */
  withheld: number;
  /** What the link rests on, besides the amount. */
  by: 'number' | 'name' | 'amount';
}
export interface Matching {
  links: Link[];
  /** Payments with more than one good answer. */
  questions: { payment: string; options: string[][] }[];
  unknown: string[];
  unpaid: string[];
}

/**
 * What a buyer may have to keep on goods, in hundredths of a percent. Income tax 1.2 (0.24 on fuel),
 * CSLL 1, COFINS 3 and PIS 0.65 make 5.85, or 4.89 on fuel. Without PIS and COFINS they make 2.2 and 1.24.
 * Between companies there is no income tax on goods: 4.65.
 */
const KEPT = [585, 220, 124, 489, 465];
/** Each of those taxes is rounded alone, so the sum can be some cents away. */
const CENTS = 2;
const MOST_TOGETHER = 12;

const COMMON = new Set(
  'ltda eireli comercio comercial servicos servico industria industrial distribuidora distribuicao produtos materiais empresa companhia brasil nacional representacoes importacao exportacao importadora exportadora solucoes tecnologia equipamentos grupo geral pagamento pagto pix ted boleto enviado enviada transferencia titulo compra fornecedor para sent payment transfer'.split(' '),
);
/** Two names that begin with the same letters, this many, may be the same company. */
const BEGINNING = 10;
const words = (text: string): string[] => simple(text).split(' ').filter((word) => word.length >= 3 && !COMMON.has(word));

/** Finds out from the text of a payment who received it. */
export function recognizer(dues: Due[]): (text: string) => Set<string> | null {
  const names = new Map<string, Set<string>>();
  const beginnings = new Map<string, Set<string>>();
  for (const due of dues) {
    const start = simple(due.name).slice(0, BEGINNING);
    if (start.length === BEGINNING) beginnings.set(start, (beginnings.get(start) ?? new Set()).add(due.supplier));
    const known = names.get(due.supplier) ?? new Set<string>();
    for (const word of words(due.name)) known.add(word);
    names.set(due.supplier, known);
  }
  const users = new Map<string, Set<string>>();
  for (const [supplier, known] of names) for (const word of known) users.set(word, (users.get(word) ?? new Set()).add(supplier));
  const all = [...users.keys()].sort();

  return (text) => {
    const digits = text.replace(/(\d)[./-](?=\d)/g, '$1').match(/\d{11,}/g) ?? [];
    const direct = [...names.keys()].filter((id) => id.length >= 11 && digits.some((run) => run.includes(id)));
    if (direct.length) return new Set(direct);
    // The same company is written in many ways, so the name only narrows the list and the amount decides.
    const alike = new Set<string>();
    const written = simple(text);
    for (let i = 0; i < written.length; i++) {
      if (i && written[i - 1] !== ' ') continue;
      for (const supplier of beginnings.get(written.slice(i, i + BEGINNING)) ?? []) alike.add(supplier);
    }
    const score = new Map<string, number>();
    for (const word of words(text)) {
      // Banks cut names short, so a beginning of 4 letters or more is enough.
      const same = users.has(word) ? [word] : word.length >= 4 ? all.filter((other) => other.startsWith(word)) : [];
      const holders = new Set(same.flatMap((other) => [...users.get(other)!]));
      for (const supplier of holders) score.set(supplier, (score.get(supplier) ?? 0) + 1 / holders.size);
    }
    const best = Math.max(...score.values());
    if (best >= 0.2) for (const [supplier, value] of score) if (value >= best / 2) alike.add(supplier);
    return alike.size ? alike : null;
  };
}

/** Numbers that the text gives as invoices: "NF 1234", "NFE 12 E 13", "DANFE 001.390". */
export function numbersIn(text: string): Set<string> {
  const found = new Set<string>();
  const plain = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  for (const [, list] of plain.matchAll(/\b(?:NF-?E?S?|NOTAS?(?: FISCA(?:L|IS))?|DANFES?|INVOICES?)\b[\s.:#-]*(?:N[RO]?S?\b[\s.:º°]*)?((?:\d[\d.]*(?:\s*(?:,|;|E|AND|\/)\s*(?=\d))?)+)/g)) {
    for (const number of list!.split(/[^\d.]+/)) {
      const clean = number.replace(/\./g, '').replace(/^0+/, '');
      if (clean) found.add(clean);
    }
  }
  return found;
}

export function matchPayments(payments: Payment[], dues: Due[]): Matching {
  const open = new Map(dues.map((due) => [due.id, due]));
  const bySupplier = new Map<string, Due[]>();
  const byValue = new Map<number, Due[]>();
  for (const due of dues) {
    bySupplier.set(due.supplier, [...(bySupplier.get(due.supplier) ?? []), due]);
    byValue.set(due.value, [...(byValue.get(due.value) ?? []), due]);
  }
  const recognize = recognizer(dues);
  const asked = payments.map((payment) => ({ payment, who: recognize(payment.text), numbers: numbersIn(payment.text) }));
  type Asked = (typeof asked)[number];

  const fits = ({ payment, who }: Asked, due: Due): boolean => open.has(due.id) && due.issued <= payment.date && (!who || who.has(due.supplier));
  const kept = (paid: number, full: number): boolean => paid < full && KEPT.some((rate) => Math.abs(full - paid - Math.round((full * rate) / 10_000)) <= CENTS);

  function exact(one: Asked): Due[][] {
    return (byValue.get(one.payment.value) ?? []).filter((due) => fits(one, due)).map((due) => [due]);
  }
  function withheld(one: Asked): Due[][] {
    const paid = one.payment.value;
    const values = new Set<number>();
    for (const rate of KEPT) {
      const middle = Math.round(paid / (1 - rate / 10_000));
      for (let value = middle - CENTS - 1; value <= middle + CENTS + 1; value++) if (kept(paid, value)) values.add(value);
    }
    return [...values].flatMap((value) => (byValue.get(value) ?? []).filter((due) => fits(one, due)).map((due) => [due]));
  }
  /** Several invoices of one supplier in one payment. Without knowing who was paid this would find sums by chance. */
  function together(one: Asked): Due[][] {
    if (!one.who || one.who.size > 5) return [];
    const found: Due[][] = [];
    for (const supplier of one.who) {
      const list = (bySupplier.get(supplier) ?? []).filter((due) => fits(one, due) && due.value < one.payment.value * 1.07).sort((a, b) => b.value - a.value);
      if (list.length < 2) continue;
      const sum = list.reduce((total, due) => total + due.value, 0);
      if (sum === one.payment.value || kept(one.payment.value, sum)) found.push(list);
      else if (list.length <= 24) for (const target of [0, ...KEPT]) search(list, one.payment.value, target, found);
    }
    return found;
  }

  function link(one: Asked, chosen: Due[], by: Link['by'] = one.who ? 'name' : 'amount'): Link {
    const full = chosen.reduce((total, due) => total + due.value, 0);
    for (const due of chosen) open.delete(due.id);
    return { payment: one.payment.id, dues: chosen.map((due) => due.id), how: chosen.length > 1 ? 'together' : full === one.payment.value ? 'exact' : 'withheld', withheld: full - one.payment.value, by };
  }

  const links: Link[] = [];
  const questions = new Map<string, string[][]>();
  let waiting = asked;
  const surety = ({ who }: Asked): number => (who?.size === 1 ? 2 : who ? 1 : 0);
  /** Equal installments of one invoice aren't a doubt: the first one due is the one being paid. */
  const first = (options: Due[][]): Due[][] => {
    const invoice = options[0]?.[0]?.invoice;
    if (options.length < 2 || !invoice || options.some((option) => option.length > 1 || option[0]!.invoice !== invoice)) return options;
    return [options.reduce((early, option) => (option[0]!.due < early[0]!.due ? option : early))];
  };
  const settle = (look: (one: Asked) => Due[][]): boolean => {
    let any = false;
    // Two payments that want the same invoice are a question too, so all of them look before any takes.
    const looked = waiting.map((one) => ({ one, options: first(look(one)) }));
    // One that says who was paid goes before one that doesn't.
    const wanted = new Map<string, number[]>();
    for (const { one, options } of looked) for (const id of new Set(options.flat().map((due) => due.id))) wanted.set(id, [...(wanted.get(id) ?? []), surety(one)]);
    for (const { one, options } of looked) {
      if (options.length !== 1 || options[0]!.some((due) => wanted.get(due.id)!.filter((other) => other >= surety(one)).length > 1 || !open.has(due.id))) continue;
      links.push(link(one, options[0]!, look === named ? 'number' : undefined));
      waiting = waiting.filter((other) => other !== one);
      any = true;
    }
    return any;
  };

  /** The number written in the text beats everything, as long as the money agrees. */
  const named = (one: Asked): Due[][] => {
    if (!one.numbers.size) return [];
    const list = dues.filter((due) => fits(one, due) && one.numbers.has(due.number.replace(/^0+/, '')));
    const full = list.reduce((total, due) => total + due.value, 0);
    if (list.length && (full === one.payment.value || kept(one.payment.value, full))) return [list];
    return list.filter((due) => due.value === one.payment.value || kept(one.payment.value, due.value)).map((due) => [due]);
  };
  /** As many equal payments as equal invoices of one supplier: all of them are paid, the oldest first. */
  const pair = (look: (one: Asked) => Due[][]): boolean => {
    const groups = new Map<string, { list: Asked[]; options: Due[] }>();
    for (const one of waiting) {
      const options = look(one);
      const equal = options.length > 1 && options.every(([due, more]) => !more && due!.supplier === options[0]![0]!.supplier && due!.value === options[0]![0]!.value);
      if (!equal || !one.who) continue;
      const key = options.map(([due]) => due!.id).sort().join();
      const group = groups.get(key) ?? { list: [], options: options.flat().sort((a, b) => a.due.localeCompare(b.due)) };
      group.list.push(one);
      groups.set(key, group);
    }
    let any = false;
    for (const { list, options } of groups.values()) {
      if (list.length !== options.length || options.some((due) => !open.has(due.id))) continue;
      list.sort((a, b) => a.payment.date.localeCompare(b.payment.date)).forEach((one, i) => links.push(link(one, [options[i]!])));
      waiting = waiting.filter((one) => !list.includes(one));
      any = true;
    }
    return any;
  };
  const steps = [named, exact, withheld, together];
  const moves = [...steps.map((look) => () => settle(look)), () => pair(exact), () => pair(withheld)];
  for (let move = 0; move < moves.length; ) move = moves[move]!() ? 0 : move + 1;

  const unknown: string[] = [];
  for (const one of waiting) {
    // The amount fits only an invoice of a company with another name: worth asking, not worth believing.
    const anyone = { ...one, who: null };
    const options = [...steps.map((look) => () => look(one)), () => exact(anyone), () => withheld(anyone)].reduce<Due[][]>((list, look) => (list.length ? list : look()), []);
    if (options.length) questions.set(one.payment.id, options.slice(0, 6).map((list) => list.map((due) => due.id)));
    else unknown.push(one.payment.id);
  }
  return { links, questions: [...questions].map(([payment, options]) => ({ payment, options })), unknown, unpaid: [...open.keys()] };
}

/** Adds to `found` the groups that add up to the payment, and stops when there are two: that is already a question. */
function search(list: Due[], paid: number, rate: number, found: Due[][]): void {
  const target = rate ? Math.round(paid / (1 - rate / 10_000)) : paid;
  const slack = rate ? CENTS + 1 : 0;
  const rest = new Array<number>(list.length + 1).fill(0);
  for (let i = list.length - 1; i >= 0; i--) rest[i] = rest[i + 1]! + list[i]!.value;
  let steps = 0;
  const chosen: Due[] = [];
  const go = (i: number, left: number): void => {
    if (found.length > 1 || steps++ > 200_000) return;
    if (Math.abs(left) <= slack && chosen.length > 1) return void found.push([...chosen]);
    if (i === list.length || left < -slack || rest[i]! < left - slack || chosen.length === MOST_TOGETHER) return;
    chosen.push(list[i]!);
    go(i + 1, left - list[i]!.value);
    chosen.pop();
    go(i + 1, left);
  };
  go(0, target);
}
