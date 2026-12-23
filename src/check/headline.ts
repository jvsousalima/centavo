import type { Result } from './check';
import { count } from './finding';

/** The answer in one line. "Everything matches" is only said when there was something to compare it with. */
export function headline({ findings, counts }: Pick<Result, 'findings' | 'counts'>, unread = 0): string {
  const many = (level: 'wrong' | 'ask'): number => findings.filter((one) => one.level === level).length;
  const wrong = many('wrong');
  const asked = many('ask');
  if (counts.purchases + counts.sales === 0) return 'There are no invoices to check';
  if (wrong) return `${count(wrong, 'thing')} ${wrong === 1 ? "doesn't" : "don't"} match`;
  if (asked) return `Nothing is wrong, but ${count(asked, 'thing')} ${asked === 1 ? 'needs' : 'need'} an answer`;
  if (unread) return `What could be read matches, but ${count(unread, 'file')} couldn't be read`;
  if (!counts.orders && !counts.movements) return 'The invoices add up. Add orders or a bank statement to compare them';
  return 'Everything matches';
}
