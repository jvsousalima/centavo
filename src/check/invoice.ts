import { t } from '../language';
import type { Invoice, InvoiceItem } from '../read/invoice';
import { cents, compare, multiply, round, subtract, text, toCents, type Decimal } from '../tax/decimal';
import { nameOf, ratesOn, TAXES, workOut, type Refusal, type Tax } from '../tax/tax';
import { percent, reais, short, type Finding } from './finding';

/** Checks that an invoice agrees with itself and with the official tables. */
export function checkInvoice(invoice: Invoice): Finding[] {
  return [...checkKey(invoice), ...checkSums(invoice), ...checkTaxes(invoice)];
}

const base = (invoice: Invoice) => ({ invoices: [invoice.key], who: invoice.seller.name });
const title = (invoice: Invoice): string => `${t('Invoice', 'Nota')} ${invoice.number}`;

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
      title: t(`${title(invoice)} has an access key that doesn't belong to it`, `${title(invoice)}: a chave de acesso não é dela`),
      money: invoice.total,
      values: [{ from: 'invoice', label: t('Access key', 'Chave de acesso'), value: key || t('none', 'nenhuma') }],
      todo: t('Look the key up on the portal of the NF-e before paying: the file may be false or changed.', 'Consulte a chave no portal da NF-e antes de pagar: o arquivo pode ser falso ou ter sido alterado.'),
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
      title: `${title(invoice)}: ${t(`quantity times price isn't the value of ${item.name}`, `quantidade vezes preço não dá o valor de ${item.name}`)}`,
      money: Math.abs(worked - item.value),
      values: [
        { from: 'invoice', label: t('Value on the item', 'Valor no item'), value: reais(item.value) },
        { from: 'rules', label: `${short(item.quantity)} ${t('at', 'a')} R$ ${short(item.price)}`, value: reais(worked) },
      ],
      todo: t('Ask the supplier for a corrected invoice.', 'Peça ao fornecedor uma nota corrigida.'),
    });
  }
  const sum = invoice.items.reduce((total, item) => total + item.cost, 0);
  // Each item can lose a cent in the rounding.
  if (Math.abs(sum - invoice.total) > Math.max(1, invoice.items.length)) {
    found.push({
      ...base(invoice),
      level: 'wrong',
      about: 'invoice',
      title: `${title(invoice)}: ${t("the items don't add up to the total", 'os itens não somam o total')}`,
      money: Math.abs(sum - invoice.total),
      values: [
        { from: 'invoice', label: 'Total', value: reais(invoice.total) },
        { from: 'rules', label: t('Sum of the items', 'Soma dos itens'), value: reais(sum) },
      ],
      todo: t('Ask the supplier which one is right before paying.', 'Pergunte ao fornecedor qual está certo antes de pagar.'),
    });
  }
  return found;
}

const called = (tax: Tax): string => ({ cbs: 'CBS', uf: t('state IBS', 'IBS do estado'), city: t('city IBS', 'IBS do município') })[tax];
const REASONS: Partial<Record<Refusal, (item: InvoiceItem) => string>> = {
  'REG-002': (item) => t(`product code ${item.product} doesn't exist`, `o NCM ${item.product} não existe`),
  'REG-004': (item) => t(`tax situation ${item.tax!.situation} doesn't exist`, `a situação tributária ${item.tax!.situation} não existe`),
  'REG-005': (item) => t(`tax classification ${item.tax!.class} doesn't exist`, `a classificação tributária ${item.tax!.class} não existe`),
  'REG-006': (item) => t(`classification ${item.tax!.class} doesn't belong to situation ${item.tax!.situation}`, `a classificação ${item.tax!.class} não é da situação ${item.tax!.situation}`),
  'REG-009': (item) => t(`classification ${item.tax!.class} needs the regular tax, and it isn't there`, `a classificação ${item.tax!.class} precisa da tributação regular, e ela não está lá`),
  'REG-010': () => t("the regular tax can't be another suspension", 'a tributação regular não pode ser outra suspensão'),
  'REG-011': (item) => t(`classification ${item.tax!.class} isn't for product code ${item.product}`, `a classificação ${item.tax!.class} não serve para o NCM ${item.product}`),
  'REG-015': (item) => t(`product code ${item.product || '(empty)'} is incomplete`, `o NCM ${item.product || '(vazio)'} está incompleto`),
  'REG-029': (item) => t(`classification ${item.tax!.class} isn't for this kind of invoice`, `a classificação ${item.tax!.class} não serve para este tipo de nota`),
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
      title: t(
        `${title(invoice)} doesn't show CBS and IBS${without.length < invoice.items.length ? ` on ${without.length} of ${invoice.items.length} items` : ''}`,
        `${title(invoice)}: não mostra CBS e IBS${without.length < invoice.items.length ? ` em ${without.length} de ${invoice.items.length} itens` : ''}`,
      ),
      money: 0,
      values: [{ from: 'invoice', label: t('Items without the taxes', 'Itens sem os impostos'), value: String(without.length) }],
      todo: t('Ask the supplier whether it should. Without them on the invoice there is no credit to follow.', 'Pergunte ao fornecedor se deveria. Sem eles na nota não há crédito para acompanhar.'),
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
      title: `${title(invoice)}: ${t(`the ${name} of the items doesn't add up to its total`, `o ${name} dos itens não soma o total`)}`.replace('o CBS', 'a CBS'),
      money: Math.abs(stated - sum),
      values: [
        { from: 'invoice', label: `Total ${name}`, value: reais(stated) },
        { from: 'rules', label: t('Sum of the items', 'Soma dos itens'), value: reais(sum) },
      ],
      todo: t('Ask the supplier for a corrected invoice.', 'Peça ao fornecedor uma nota corrigida.'),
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
          { from: 'rules', label: nameOf(tax.class) ?? t('Official tables', 'Tabelas oficiais'), value: t('refused', 'recusado') },
        ],
        todo: t('Ask the supplier to correct the classification: the tax depends on it.', 'Peça ao fornecedor para corrigir a classificação: o imposto depende dela.'),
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
      title: `${title(invoice)}: ${t(`the base of CBS and IBS on ${item.name} isn't what its values add up to`, `a base de CBS e IBS de ${item.name} não é a soma dos valores dela`)}`,
      money: Math.round((Math.abs(toCents(theirs.base) - item.expectedBase) * rate) / 100),
      values: [
        { from: 'invoice', label: t('Base used', 'Base usada'), value: reais(toCents(theirs.base)) },
        { from: 'rules', label: t('Value, freight and other costs, less discount and the old taxes', 'Valor, frete e outras despesas, menos o desconto e os impostos antigos'), value: reais(item.expectedBase) },
      ],
      todo: t('Ask the supplier how the base was worked out.', 'Pergunte ao fornecedor como a base foi calculada.'),
    });
  }
  const wrong = TAXES.filter((name) => toCents(theirs.parts[name].value) !== toCents(right.parts[name].value) || (official && compare(theirs.parts[name].rate, right.parts[name].rate) !== 0));
  if (wrong.length) {
    const difference = wrong.reduce((sum, name) => sum + toCents(subtract(theirs.parts[name].value, right.parts[name].value)), 0);
    const describe = (parts: typeof right.parts | typeof theirs.parts, name: Tax): string => {
      const part = parts[name];
      const cut = part.cut && ('cut' in part.cut ? part.cut.cut : part.cut);
      return `${reais(toCents(round(part.value, 2)))} (${percent(part.rate)}${cut && cut.n ? ` ${t('cut by', 'com redução de')} ${percent(cut)}` : ''})`;
    };
    found.push({
      ...about,
      level: 'wrong',
      title: `${title(invoice)}: ${t(
        `${wrong.map(called).join(' and ')} on ${item.name} ${wrong.length > 1 ? 'are' : 'is'} wrong`,
        `${wrong.map(called).join(' e ')} de ${item.name} ${wrong.length > 1 ? 'não batem' : 'não bate'}`,
      )}`,
      money: Math.abs(difference),
      values: wrong.flatMap((name) => [
        { from: 'invoice' as const, label: `${called(name)} ${t('charged', 'na nota')}`, value: describe(theirs.parts, name) },
        { from: 'rules' as const, label: `${called(name)} ${t('by the official rules', 'pelas regras oficiais')}`, value: describe(right.parts, name) },
      ]),
      todo: difference > 0 ? t('Ask for a corrected invoice: the tax is too high.', 'Peça uma nota corrigida: o imposto está alto demais.') : t('Ask for a corrected invoice: the tax is too low.', 'Peça uma nota corrigida: o imposto está baixo demais.'),
    });
  }
  return found;
}
