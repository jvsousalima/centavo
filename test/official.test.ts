import { describe, expect, it } from 'vitest';
import { decimal, text, type Decimal } from '../src/tax/decimal';
import { workOut, type Refusal, type TaxItem, type Worked } from '../src/tax/tax';

/**
 * Inputs and expected values copied from the tests of the calculator that the Receita Federal published
 * (MIT), without the ones about Imposto Seletivo and sales to the government.
 */
const item = (product: string, situation: string, code: string, base: string, more: Partial<TaxItem> = {}): TaxItem => ({
  product,
  situation,
  class: code,
  base: decimal(base),
  ...more,
});
const rates = (cbs: string, uf: string, city: string) => ({ rates: { cbs: decimal(cbs), uf: decimal(uf), city: decimal(city) } });
const regular = (situation: string, code: string) => ({ regular: { situation, class: code } });

function worked(one: TaxItem, date = '2026-01-01'): Worked {
  const answer = workOut(one, date);
  if (answer.refused || !answer.worked) throw new Error(`Refused: ${answer.refused}`);
  return answer.worked;
}
const two = (value: Decimal | undefined): string | undefined => value && text(value, 2);
const values = (one: Worked) => [one.base, one.parts.cbs.value, one.parts.uf.value, one.parts.city.value, one.ibs].map(two);

describe('values of the official tests', () => {
  it('000001: full tax in 2026', () => {
    expect(values(worked(item('24021000', '000', '000001', '200')))).toEqual(['200.00', '1.80', '0.20', '0.00', '0.20']);
  });
  it('000001: full tax in 2027 with the rates given', () => {
    const one = worked(item('09024000', '000', '000001', '200', rates('8.4', '0.05', '0.05')), '2027-01-01');
    expect(values(one)).toEqual(['200.00', '16.80', '0.10', '0.10', '0.20']);
  });
  it('200002: cut of 100%', () => {
    expect(values(worked(item('24021000', '200', '200002', '200')))).toEqual(['200.00', '0.00', '0.00', '0.00', '0.00']);
  });
  it('200032: cut of 60%', () => {
    const one = worked(item('24021000', '200', '200032', '200'));
    expect(values(one)).toEqual(['200.00', '0.72', '0.08', '0.00', '0.08']);
    expect(two(one.parts.cbs.cut?.cut)).toBe('60.00');
    expect(two(one.parts.cbs.cut?.effective)).toBe('0.36');
  });
  it('550001: suspended, with the regular tax shown', () => {
    const one = worked(item('24021000', '550', '550001', '200', regular('000', '000001')));
    expect(values(one)).toEqual(['200.00', '0.00', '0.00', '0.00', '0.00']);
    expect(two(one.regular?.cbs.value)).toBe('1.80');
    expect(two(one.regular?.uf.value)).toBe('0.20');
  });
});

describe('rounding cases of the official tests', () => {
  it('T1: exactly half goes to the even digit', () => {
    expect(values(worked(item('84713012', '000', '000001', '25')))).toEqual(['25.00', '0.22', '0.02', '0.00', '0.02']);
  });
  it('T2: IBS is the sum of the two rounded parts', () => {
    const one = worked(item('84713012', '000', '000001', '12', rates('8.8', '0.05', '0.05')), '2027-01-01');
    expect(values(one)).toEqual(['12.00', '1.06', '0.01', '0.01', '0.02']);
  });
  it('T4: the published rate is the one that multiplies', () => {
    const one = worked(item('39269030', '200', '200030', '1000000', rates('8.8123', '0.05', '0.05')), '2027-01-01');
    expect(values(one)).toEqual(['1000000.00', '35249.00', '200.00', '200.00', '400.00']);
    expect(text(one.parts.cbs.cut!.effective, 4)).toBe('3.5249');
  });
  it('total of the CBS: each item is rounded alone', () => {
    expect(['2315.79', '690.52'].map((base) => two(worked(item('84713012', '000', '000001', base)).parts.cbs.value))).toEqual(['20.84', '6.21']);
  });
});

describe('refusals of the official tests', () => {
  const cases: [string, TaxItem, Refusal][] = [
    ['unknown product', item('99999999', '000', '000001', '200'), 'REG-002'],
    ['unknown situation', item('24021000', '999', '000001', '200'), 'REG-004'],
    ['unknown classification', item('24021000', '000', '999999', '200'), 'REG-005'],
    ['classification of another situation', item('24021000', '000', '200003', '200'), 'REG-006'],
    ['regular tax missing', item('24021000', '550', '550001', '200'), 'REG-009'],
    ['suspension inside a suspension', item('24021000', '550', '550001', '200', regular('550', '550001')), 'REG-010'],
    ['product outside the classification', item('24021000', '200', '200003', '200'), 'REG-011'],
  ];
  it.each(cases)('%s', (_, one, refused) => expect(workOut(one, '2026-01-01').refused).toBe(refused));
});
