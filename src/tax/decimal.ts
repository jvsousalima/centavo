/**
 * Exact decimal numbers. Money and taxes can't go through binary floating point: 1.005 isn't 1.005
 * there, and half a cent decides which way a value is rounded.
 */
export interface Decimal {
  /** The digits, as an integer. */
  readonly n: bigint;
  /** How many of them come after the point. */
  readonly s: number;
}

export const ZERO: Decimal = { n: 0n, s: 0 };
export const ONE: Decimal = { n: 1n, s: 0 };

const power = (s: number): bigint => 10n ** BigInt(s);

/** Reads "1234.56". Returns null when the text isn't a plain number. */
export function read(text: string | undefined | null): Decimal | null {
  const parts = /^\s*([+-]?)(\d+)(?:\.(\d+))?\s*$/.exec(text ?? '');
  if (!parts) return null;
  const after = parts[3] ?? '';
  const n = BigInt(parts[2]! + after);
  return { n: parts[1] === '-' ? -n : n, s: after.length };
}

export function decimal(value: string | number): Decimal {
  const result = read(typeof value === 'number' ? plain(value) : value);
  if (!result) throw new Error(`Not a number: ${value}`);
  return result;
}

/** The shortest text of a number, without an exponent. */
function plain(value: number): string {
  const text = String(value);
  return text.includes('e') ? value.toFixed(20).replace(/\.?0+$/, '') : text;
}

/** From whole cents. */
export const cents = (value: number): Decimal => ({ n: BigInt(Math.round(value)), s: 2 });

const at = (a: Decimal, s: number): bigint => a.n * power(s - a.s);

export function add(a: Decimal, b: Decimal): Decimal {
  const s = Math.max(a.s, b.s);
  return { n: at(a, s) + at(b, s), s };
}
export const minus = (a: Decimal): Decimal => ({ n: -a.n, s: a.s });
export const subtract = (a: Decimal, b: Decimal): Decimal => add(a, minus(b));
export const multiply = (a: Decimal, b: Decimal): Decimal => ({ n: a.n * b.n, s: a.s + b.s });
/** Moves the point to the left: 12.5 with 2 becomes 0.125. */
export const shift = (a: Decimal, places: number): Decimal =>
  places >= 0 ? { n: a.n, s: a.s + places } : { n: a.n * power(-places), s: a.s };

export function compare(a: Decimal, b: Decimal): number {
  const s = Math.max(a.s, b.s);
  const difference = at(a, s) - at(b, s);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}
export const isZero = (a: Decimal): boolean => a.n === 0n;

/** Rounds to the nearest; exactly half goes to the even digit, as in ABNT NBR 5891. */
export function round(a: Decimal, places: number): Decimal {
  if (a.s <= places) return { n: at(a, places), s: places };
  return { n: halfEven(a.n, power(a.s - places)), s: places };
}

function halfEven(n: bigint, by: bigint): bigint {
  const sign = n < 0n !== by < 0n ? -1n : 1n;
  const top = n < 0n ? -n : n;
  const bottom = by < 0n ? -by : by;
  const whole = top / bottom;
  const twice = (top % bottom) * 2n;
  return sign * (twice > bottom || (twice === bottom && whole % 2n === 1n) ? whole + 1n : whole);
}

/** Divides, keeping 34 digits. */
export function divide(a: Decimal, b: Decimal): Decimal {
  if (b.n === 0n) throw new Error('Division by zero');
  const digits = 34 + b.n.toString().length;
  return { n: halfEven(a.n * power(digits), b.n), s: a.s + digits - b.s };
}

export function text(a: Decimal, places = a.s): string {
  const r = round(a, places);
  const digits = (r.n < 0n ? -r.n : r.n).toString().padStart(places + 1, '0');
  const sign = r.n < 0n ? '-' : '';
  return places ? `${sign}${digits.slice(0, -places)}.${digits.slice(-places)}` : sign + digits;
}

/** Whole cents, for sums and for the screen. */
export const toCents = (a: Decimal): number => Number(round(a, 2).n);
export const toNumber = (a: Decimal): number => Number(text(a));
