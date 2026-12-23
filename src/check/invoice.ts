import type { Invoice, InvoiceItem } from '../read/invoice';
import { cents, compare, multiply, round, subtract, text, toCents, type Decimal } from '../tax/decimal';
import { nameOf, ratesOn, TAXES, workOut, type Refusal, type Tax } from '../tax/tax';
import { percent, reais, short, type Finding } from './finding';

/** Checks that an invoice agrees with itself and with the official tables. */
export function checkInvoice(invoice: Invoice): Finding[] {
  return [...checkKey(invoice), ...checkSums(invoice), ...checkTaxes(invoice)];
}

const base = (invoice: Invoice) => ({ invoices: [invoice.key], who: invoice.seller.name });
const title = (invoice: Invoice): string => `Invoice ${invoice.number}`;

/** The last of the 44 digits comes from the other 43. */
export function keyDigit(digits: string): number {
  let sum = 0;
  for (let i = digits.length - 1, weight = 2; i >= 0; i--, weight = weight === 9 ? 2 : weight + 1) sum += Number(digits[i]) * weight;
  const rest = sum % 11;
  return rest < 2 ? 0 : 11 - rest;
}

function checkKey(invoice: Invoice): Finding[] {
  const { key } = invoice;
  const right =
    key.length === 44 &&
    keyDigit(key.slice(0, 43)) === Number(key[43]) &&
    key.slice(2, 6) === invoice.date.slice(2, 4) + invoice.date.slice(5, 7) &&
    key.slice(6, 20) === invoice.seller.id.padStart(14, '0') &&
    Number(key.slice(20, 22)) === invoice.document &&
    Number(key.slice(25, 34)) === Number(invoice.number);
  if (right) return [];
  return [
    {
      ...base(invoice),
      level: 'wrong',
      about: 'invoice',
      title: `${title(invoice)} has an access key that doesn't belong to it`,
      money: invoice.total,
      values: [{ from: 'invoice', label: 'Access key', value: key || 'none' }],
      todo: 'Look the key up on the portal of the NF-e before paying: the file may be false or changed.',
    },
  ];
}

function checkSums(invoice: Invoice): Finding[] {
  const found: Finding[] = [];
  for (const item of invoice.items) {
    const worked = toCents(multiply(item.quantity, item.price));
    if (Math.abs(worked - item.value) <= 1) continue;
    found.push({
      ...base(invoice),
      level: 'wrong',
      about: 'invoice',
      title: `${title(invoice)}: quantity times price isn't the value of ${item.name}`,
      money: Math.abs(worked - item.value),
      values: [
        { from: 'invoice', label: 'Value on the item', value: reais(item.value) },
        { from: 'rules', label: `${short(item.quantity)} at R$ ${short(item.price)}`, value: reais(worked) },
      ],
      todo: 'Ask the supplier for a corrected invoice.',
    });
  }
  const sum = invoice.items.reduce((total, item) => total + item.cost, 0);
  // Each item can lose a cent in the rounding.
  if (Math.abs(sum - invoice.total) > Math.max(1, invoice.items.length)) {
    found.push({
      ...base(invoice),
      level: 'wrong',
      about: 'invoice',
      title: `${title(invoice)}: the items don't add up to the total`,
      money: Math.abs(sum - invoice.total),
      values: [
        { from: 'invoice', label: 'Total', value: reais(invoice.total) },
        { from: 'rules', label: 'Sum of the items', value: reais(sum) },
      ],
      todo: 'Ask the supplier which one is right before paying.',
    });
  }
  return found;
}

const NAMES: Record<Tax, string> = { cbs: 'CBS', uf: 'state IBS', city: 'city IBS' };
const REASONS: Partial<Record<Refusal, (item: InvoiceItem) => string>> = {
  'REG-002': (item) => `product code ${item.product} doesn't exist`,
  'REG-004': (item) => `tax situation ${item.tax!.situation} doesn't exist`,
  'REG-005': (item) => `tax classification ${item.tax!.class} doesn't exist`,
  'REG-006': (item) => `classification ${item.tax!.class} doesn't belong to situation ${item.tax!.situation}`,
  'REG-009': (item) => `classification ${item.tax!.class} needs the regular tax, and it isn't there`,
  'REG-010': () => "the regular tax can't be another suspension",
  'REG-011': (item) => `classification ${item.tax!.class} isn't for product code ${item.product}`,
  'REG-015': (item) => `product code ${item.product || '(empty)'} is incomplete`,
  'REG-029': (item) => `classification ${item.tax!.class} isn't for this kind of invoice`,
};

function checkTaxes(invoice: Invoice): Finding[] {
  if (invoice.date < '2026') return [];
  // Companies in the Simples Nacional (1, 2 and 4) follow other rules.
  const regular = invoice.seller.regime === '3';
  const without = invoice.items.filter((item) => !item.tax);
  const found: Finding[] = [];
  if (regular && without.length) {
    found.push({
      ...base(invoice),
      level: 'note',
      about: 'tax',
      title: `${title(invoice)} doesn't show CBS and IBS${without.length < invoice.items.length ? ` on ${without.length} of ${invoice.items.length} items` : ''}`,
      money: 0,
      values: [{ from: 'invoice', label: 'Items without the taxes', value: String(without.length) }],
      todo: 'Ask the supplier whether it should. Without them on the invoice there is no credit to follow.',
    });
  }
  for (const item of invoice.items) found.push(...checkItem(invoice, item));

  const shown = invoice.items.flatMap((item) => item.tax?.values ?? []);
  const sums: [string, number | undefined, Decimal[]][] = [
    ['CBS', invoice.stated.cbs, shown.map((one) => one.parts.cbs.value)],
    ['IBS', invoice.stated.ibs, shown.map((one) => one.ibs)],
  ];
  for (const [name, stated, parts] of sums) {
    const sum = parts.reduce((total, one) => total + toCents(one), 0);
    if (stated === undefined || stated === sum) continue;
    found.push({
      ...base(invoice),
      level: 'wrong',
      about: 'tax',
      title: `${title(invoice)}: the ${name} of the items doesn't add up to its total`,
      money: Math.abs(stated - sum),
      values: [
        { from: 'invoice', label: `Total ${name}`, value: reais(stated) },
        { from: 'rules', label: 'Sum of the items', value: reais(sum) },
      ],
      todo: 'Ask the supplier for a corrected invoice.',
    });
  }
  return found;
}

function checkItem(invoice: Invoice, item: InvoiceItem): Finding[] {
  const { tax } = item;
  if (!tax) return [];
  const about = { ...base(invoice), about: 'tax' as const };
  const theirs = tax.values;
  const own = theirs && { cbs: theirs.parts.cbs.rate, uf: theirs.parts.uf.rate, city: theirs.parts.city.rate };
  const official = ratesOn(invoice.date);
  const answer = workOut(
    {
      product: item.product,
      situation: tax.situation,
      class: tax.class,
      base: theirs?.base ?? cents(item.expectedBase),
      regular: tax.regular,
      // The official tables end in 2026. After that the rate of the invoice is taken as given.
      ...(official ? {} : { rates: own ?? undefined }),
    },
    invoice.date,
    invoice.document,
  );
  if (answer.refused) {
    const reason = REASONS[answer.refused];
    if (!reason) return [];
    return [
      {
        ...about,
        level: 'wrong',
        title: `${title(invoice)}: ${reason(item)}`,
        money: theirs ? toCents(theirs.parts.cbs.value) + toCents(theirs.ibs) : 0,
        values: [
          { from: 'invoice', label: item.name, value: `${item.product}, ${tax.situation}, ${tax.class}` },
          { from: 'rules', label: nameOf(tax.class) ?? 'Official tables', value: 'refused' },
        ],
        todo: 'Ask the supplier to correct the classification: the tax depends on it.',
      },
    ];
  }
  const right = answer.worked;
  if (!right || !theirs) return [];

  const found: Finding[] = [];
  if (Math.abs(toCents(theirs.base) - item.expectedBase) > 1 && compare(right.base, theirs.base) === 0) {
    const rate = TAXES.reduce((sum, name) => sum + Number(text(right.parts[name].cut?.effective ?? right.parts[name].rate)), 0);
    found.push({
      ...about,
      level: 'ask',
      title: `${title(invoice)}: the base of CBS and IBS on ${item.name} isn't what its values add up to`,
      money: Math.round((Math.abs(toCents(theirs.base) - item.expectedBase) * rate) / 100),
      values: [
        { from: 'invoice', label: 'Base used', value: reais(toCents(theirs.base)) },
        { from: 'rules', label: 'Value, freight and other costs, less discount and the old taxes', value: reais(item.expectedBase) },
      ],
      todo: 'Ask the supplier how the base was worked out.',
    });
  }
  const wrong = TAXES.filter((name) => toCents(theirs.parts[name].value) !== toCents(right.parts[name].value) || (official && compare(theirs.parts[name].rate, right.parts[name].rate) !== 0));
  if (wrong.length) {
    const difference = wrong.reduce((sum, name) => sum + toCents(subtract(theirs.parts[name].value, right.parts[name].value)), 0);
    const describe = (parts: typeof right.parts | typeof theirs.parts, name: Tax): string => {
      const part = parts[name];
      const cut = part.cut && ('cut' in part.cut ? part.cut.cut : part.cut);
      return `${reais(toCents(round(part.value, 2)))} (${percent(part.rate)}${cut && cut.n ? ` cut by ${percent(cut)}` : ''})`;
    };
    found.push({
      ...about,
      level: 'wrong',
      title: `${title(invoice)}: ${wrong.map((name) => NAMES[name]).join(' and ')} on ${item.name} ${wrong.length > 1 ? 'are' : 'is'} wrong`,
      money: Math.abs(difference),
      values: wrong.flatMap((name) => [
        { from: 'invoice' as const, label: `${NAMES[name]} charged`, value: describe(theirs.parts, name) },
        { from: 'rules' as const, label: `${NAMES[name]} by the official rules`, value: describe(right.parts, name) },
      ]),
      todo: difference > 0 ? 'Ask for a corrected invoice: the tax is too high.' : 'Ask for a corrected invoice: the tax is too low.',
    });
  }
  return found;
}
