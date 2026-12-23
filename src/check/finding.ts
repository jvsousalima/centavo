import { local } from '../language';
import { text, type Decimal } from '../tax/decimal';

export type Source = 'invoice' | 'order' | 'bank' | 'rules';
export interface Finding {
  /** `wrong` doesn't match, `ask` needs a person, `note` is only good to know. */
  level: 'wrong' | 'ask' | 'note';
  about: 'invoice' | 'tax' | 'order' | 'payment';
  title: string;
  /** Money at stake, in cents. */
  money: number;
  /** Keys of the invoices. */
  invoices: string[];
  /** Who it is with. */
  who: string;
  /** What each source says. */
  values: { from: Source; label: string; value: string }[];
  todo: string;
}

export function reais(cents: number): string {
  const digits = Math.abs(cents).toString().padStart(3, '0');
  return `${cents < 0 ? '-' : ''}R$ ${local(`${digits.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ',')}.${digits.slice(-2)}`)}`;
}
/** Without zeros that say nothing: 2.0000 becomes 2. */
const trim = (value: Decimal): string => text(value).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
export const short = (value: Decimal): string => local(trim(value));
export const percent = (value: Decimal): string => `${short(value)}%`;
export const count = (many: number, one: string, more = `${one}s`): string => `${many} ${many === 1 ? one : more}`;
/** A unit price can have more than two places, and never fewer. */
export const unitPrice = (value: Decimal): string => {
  const places = Math.max(2, (trim(value).split('.')[1] ?? '').length);
  const [whole, after] = text(value, places).split('.');
  return `R$ ${local(`${whole!.replace(/\B(?=(\d{3})+$)/g, ',')}.${after}`)}`;
};
