import tables from './tables.json';
import { add, compare, decimal, multiply, ONE, read, round, shift, subtract, ZERO, type Decimal } from './decimal';
import { work } from './formula';

/**
 * Works out CBS and IBS of one item of an invoice of goods, following the calculator that the Receita
 * Federal published (MIT): the same tables, the same formulas, the same order of checks and the same
 * rounding. It leaves out Imposto Seletivo, fuel with a single tax and sales to the government.
 */
export interface TaxItem {
  /** NCM, the code of the product. */
  product: string;
  /** CST. */
  situation: string;
  /** cClassTrib. */
  class: string;
  base: Decimal;
  /** What the tax would be without the suspension. Some situations demand it. */
  regular?: { situation: string; class: string };
  /** From 2027 on the tables have no rates, so whoever asks has to say them, in percent. */
  rates?: Rates;
}
export interface Rates {
  cbs: Decimal;
  uf: Decimal;
  city: Decimal;
}
export type Tax = 'cbs' | 'uf' | 'city';
export const TAXES: Tax[] = ['cbs', 'uf', 'city'];

export interface Part {
  /** In percent, like everything called a rate or a cut here. */
  rate: Decimal;
  cut?: { cut: Decimal; effective: Decimal };
  deferred?: { part: Decimal; value: Decimal };
  value: Decimal;
}
export interface Worked {
  base: Decimal;
  parts: Record<Tax, Part>;
  /** IBS of the state plus IBS of the city. */
  ibs: Decimal;
  regular?: Record<Tax, { effective: Decimal; value: Decimal }>;
}
/** The number of the error in the official calculator, so the two can be compared. */
export type Refusal =
  | 'REG-002' // the product code doesn't exist
  | 'REG-004' // the tax situation doesn't exist
  | 'REG-005' // the classification doesn't exist
  | 'REG-006' // the classification belongs to another situation
  | 'REG-009' // the regular tax is missing
  | 'REG-010' // the regular tax doesn't go with a suspension
  | 'REG-011' // the classification isn't for this product
  | 'REG-015' // the product code is incomplete
  | 'REG-029' // the classification isn't for this kind of invoice
  | 'REG-037' // no rates for this year
  | 'unfinished' // the official calculator doesn't do this one yet
  | 'selective'; // it has Imposto Seletivo, and this one doesn't do it

/** `null` in `worked` means that the situation has no tax to show, such as an export. */
export type Answer = { refused: Refusal } | { refused?: undefined; worked: Worked | null };

type Dates = [string, string?];
interface Class {
  situation: string;
  name: string;
  kind: string;
  treatment: number;
  dates: Dates;
  cuts: Partial<Record<Tax, string>>;
  documents: number[];
  products: [string, Dates, [string, string, string?][]?][];
}
interface Treatment {
  name: string;
  rate: string | null;
  effective: string | null;
  base: string;
  tax: string;
  deferredPart: string | null;
  deferred: string | null;
  suspended: boolean;
  notWithSuspension: boolean;
  unfinished: boolean;
}
const classes = tables.classes as unknown as Record<string, Class>;
const treatments = tables.treatments as unknown as Record<string, Treatment>;
const situations = tables.situations as unknown as Record<string, { name: string; values: boolean; reduced: boolean; dates: Dates }>;

export const tablesOf = { version: tables.version, date: tables.date.slice(0, 10), source: tables.source, commit: tables.commit };
export const nameOf = (code: string): string | undefined => classes[code]?.name;
export const situationOf = (code: string): string | undefined => situations[code]?.name;

const within = (date: string, [from, to]: Dates): boolean => date >= from && (to === undefined || date <= to);

const products = new Set<string>();
for (let i = 0; i < tables.products.length; i += 8) products.add(tables.products.slice(i, i + 8));
const productsWithDates = tables.productsWithDates as [string, string, string?][];
export const productExists = (code: string, date: string): boolean =>
  products.has(code) || productsWithDates.some(([other, ...dates]) => other === code && within(date, dates));

/** The rates in the official tables, or null when they have none for that day. */
export function ratesOn(date: string): Rates | null {
  const rate = (tax: Tax): Decimal | null => read(tables.rates.find((row) => row.tax === tax && within(date, row.dates as Dates))?.value);
  const [cbs, uf, city] = TAXES.map(rate);
  return cbs && uf && city ? { cbs, uf, city } : null;
}

/** Same truth table as in their NcmAplicavelService: an exception wins, unless another entry has none. */
function goesWith(product: string, of: Class, date: string): boolean {
  const rows = of.products.filter(([prefix]) => product.startsWith(prefix));
  const valid = rows.filter(([, dates]) => within(date, dates));
  if (!valid.length) return false;
  const live = (except: [string, string, string?][] = []) => except.filter(([, ...dates]) => within(date, dates));
  const excepted = rows.some(([, , except]) => live(except).some(([prefix]) => product.startsWith(prefix)));
  return !excepted || valid.some(([, , except]) => !live(except).length);
}

/** `document` is 55 for NF-e and 65 for NFC-e. */
export function workOut(item: TaxItem, date: string, document = 55): Answer {
  // The official calculator treats a code of zeros as no code at all.
  const product = /^(00|00000000)$/.test(item.product) ? '' : item.product;
  if (product && !productExists(product, date)) return { refused: 'REG-002' };

  const situation = situations[item.situation];
  if (!situation || !within(date, situation.dates)) return { refused: 'REG-004' };

  let rates = ratesOn(date);
  if (!rates) {
    rates = item.rates ?? null;
    if (!rates && situation.values) return { refused: 'REG-037' };
  }

  const look = (code: string, under: string): Class | Refusal => {
    const found = classes[code];
    if (!found || !within(date, found.dates)) return 'REG-005';
    if (product && found.situation !== under) return 'REG-006';
    return found.documents.includes(document) ? found : 'REG-029';
  };
  let used = look(item.class, item.situation);
  if (typeof used === 'string') return { refused: used };
  let how = treatments[used.treatment]!;

  const suspended = how.suspended;
  if (suspended) {
    if (!item.regular) return { refused: 'REG-009' };
    used = look(item.regular.class, item.regular.situation);
    if (typeof used === 'string') return { refused: used };
    how = treatments[used.treatment]!;
    if (how.notWithSuspension) return { refused: 'REG-010' };
  }
  if (used.products.length) {
    if (product.length !== 8) return { refused: 'REG-015' };
    if (!goesWith(product, used, date)) return { refused: 'REG-011' };
  }
  if (date >= '2027' && product && (tables.selective as string[]).some((prefix) => product.startsWith(prefix))) return { refused: 'selective' };
  if (how.unfinished) return { refused: 'unfinished' };
  if (!situation.values) return { worked: null };

  const parts = {} as Record<Tax, Part>;
  const regular = {} as NonNullable<Worked['regular']>;
  let base = ZERO;
  for (const tax of TAXES) {
    const known: Record<string, Decimal> = {
      baseCalculoInformada: item.base,
      impostoSeletivoInformado: ZERO,
      impostoSeletivoCalculado: ZERO,
      pRedutorCompraGov: ZERO,
      percentualReducao: shift(decimal(used.cuts[tax] ?? '0'), 2),
      aliquota: used.kind === 'Sem alíquota' && !item.rates ? ZERO : shift(rates?.[tax] ?? ZERO, 2),
    };
    // A rate that somebody wrote is used even when the formula is a fixed number.
    const formula = how.rate ?? '0';
    known.aliquota = publish(item.rates && !/\baliquota\b/.test(formula) ? known.aliquota! : work(formula, known));
    known.aliquotaEfetiva = publish(work(how.effective ?? 'aliquota', known));
    base = round(work(how.base, known), 2);
    if (compare(base, ZERO) < 0) base = ZERO;
    known.baseCalculo = base;
    const exact = work(how.tax, known);
    let value = round(exact, 2);

    if (suspended) {
      parts[tax] = { rate: ZERO, value: ZERO };
      const effective = publish(multiply(known.aliquota!, subtract(ONE, known.percentualReducao!)));
      regular[tax] = { effective: shift(effective, -2), value: round(multiply(base, effective), 2) };
      continue;
    }
    const part: Part = { rate: shift(known.aliquota!, -2), value };
    if (situations[used.situation]!.reduced && used.cuts[tax] !== undefined) {
      part.cut = { cut: decimal(used.cuts[tax]!), effective: shift(known.aliquotaEfetiva, -2) };
    }
    if (how.deferredPart && how.deferred) {
      const share = publish(work(how.deferredPart, { ...known, tributoCalculado: value }));
      const put = round(work(how.deferred, { ...known, percentualDiferimento: share, tributoCalculado: exact }), 2);
      value = subtract(value, put);
      part.deferred = { part: shift(share, -2), value: put };
      part.value = compare(value, ZERO) < 0 ? ZERO : value;
    }
    parts[tax] = part;
  }
  const ibs = add(round(parts.uf.value, 2), round(parts.city.value, 2));
  return { worked: { base, parts, ibs, ...(suspended ? { regular } : {}) } };
}

/** A rate goes on the invoice with up to 4 places in percent, and it is the rounded one that multiplies. */
const publish = (fraction: Decimal): Decimal => shift(round(shift(fraction, -2), 4), 2);
