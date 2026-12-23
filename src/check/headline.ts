import { t } from '../language';
import type { Result } from './check';
import { count } from './finding';

/** The answer in one line. "Everything matches" is only said when there was something to compare it with. */
export function headline({ findings, counts }: Pick<Result, 'findings' | 'counts'>, unread = 0): string {
  const many = (level: 'wrong' | 'ask'): number => findings.filter((one) => one.level === level).length;
  const wrong = many('wrong');
  const asked = many('ask');
  if (counts.purchases + counts.sales === 0) return t('There are no invoices to check', 'Não há notas para conferir');
  if (wrong) return t(`${count(wrong, 'thing')} ${wrong === 1 ? "doesn't" : "don't"} match`, count(wrong, 'coisa não bate', 'coisas não batem'));
  if (asked) return t(`Nothing is wrong, but ${count(asked, 'thing')} ${asked === 1 ? 'needs' : 'need'} an answer`, `Nada está errado, mas ${count(asked, 'coisa precisa', 'coisas precisam')} de resposta`);
  if (unread) return t(`What could be read matches, but ${count(unread, 'file')} couldn't be read`, `O que deu para ler bate, mas ${count(unread, 'arquivo não pôde ser lido', 'arquivos não puderam ser lidos')}`);
  if (!counts.orders && !counts.movements) return t('The invoices add up. Add orders or a bank statement to compare them', 'As contas das notas fecham. Junte pedidos ou um extrato para comparar');
  return t('Everything matches', 'Tudo bate');
}
