import { add, decimal, divide, multiply, subtract, type Decimal } from './decimal';

/**
 * Works out the formulas of the official tables, such as "aliquota*(1-percentualReducao)". They stay as
 * the Receita Federal wrote them, so a new version of the tables needs no new code here.
 */
export function work(formula: string, values: Record<string, Decimal>): Decimal {
  const parts = formula.match(/[A-Za-z_]\w*|\d+(?:\.\d+)?|[-+*/()]|\S/g) ?? [];
  let next = 0;

  const sum = (): Decimal => {
    let left = product();
    while (parts[next] === '+' || parts[next] === '-') left = (parts[next++] === '+' ? add : subtract)(left, product());
    return left;
  };
  const product = (): Decimal => {
    let left = one();
    while (parts[next] === '*' || parts[next] === '/') left = (parts[next++] === '*' ? multiply : divide)(left, one());
    return left;
  };
  const one = (): Decimal => {
    const part = parts[next++];
    if (part === '(') {
      const inside = sum();
      if (parts[next++] !== ')') throw new Error(`Missing ")" in the formula ${formula}`);
      return inside;
    }
    if (part && /^\d/.test(part)) return decimal(part);
    const value = part === undefined ? undefined : values[part];
    if (!value) throw new Error(`Can't work out "${part ?? ''}" in the formula ${formula}`);
    return value;
  };

  const result = sum();
  if (next < parts.length) throw new Error(`Can't work out "${parts[next]}" in the formula ${formula}`);
  return result;
}
