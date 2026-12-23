/**
 * Tries the matching on real payments. The federal government publishes its invoices and its payments
 * (Portal da Transparencia, CGU). Each agency is taken as a company, and the note of each payment, which
 * often says "NF 1234", is hidden from the matching and used as the answer.
 *
 *   npx tsx bench/payments.ts <folder with the CSV files> [--save]
 *
 * The files have names of suppliers, so nothing but totals is written.
 */
import { createReadStream, readdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { matchPayments, type Due, type Payment } from '../src/check/payments';
import { numbersOfNote } from './note';

const folder = process.argv[2];
if (!folder) throw new Error('Say where the CSV files are');
const files = readdirSync(folder);
const cut = (line: string): string[] => line.slice(1, -1).split('";"');
const cents = (text: string): number => Math.round(Number(text.replaceAll('.', '').replace(',', '.')) * 100);
const iso = (text: string): string => `${text.slice(6, 10)}-${text.slice(3, 5)}-${text.slice(0, 2)}`;
async function rows(end: string, use: (cells: string[]) => void): Promise<void> {
  for (const file of files.filter((name) => name.endsWith(end))) {
    let head = true;
    for await (const line of createInterface({ input: createReadStream(join(folder!, file), 'latin1'), crlfDelay: Infinity })) {
      if (!head) use(cut(line));
      head = false;
    }
  }
}

const invoices = new Map<string, Due[]>();
await rows('_NFe_NotaFiscal.csv', (c) => {
  if (c[8]!.length !== 14) return;
  const day = iso(c[5]!);
  const list = invoices.get(c[15]!) ?? [];
  list.push({ id: c[0]!, number: c[3]!, supplier: c[8]!, name: c[9]!, issued: day, due: day, value: cents(c[24]!) });
  invoices.set(c[15]!, list);
});
type Real = Payment & { supplier: string; name: string; note: string };
const payments = new Map<string, Real[]>();
await rows('_Despesas_Pagamento.csv', (c) => {
  const goods = c[26] === 'Material de Consumo' || c[26] === 'Equipamentos e Material Permanente';
  if (c[3] !== 'OB' || /CANCEL/.test(c[5]!) || !goods || !/^\d{14}$/.test(c[15]!)) return;
  const value = cents(c[32]!);
  if (value <= 0) return;
  const list = payments.get(c[9]!) ?? [];
  list.push({ id: c[0]!, date: iso(c[2]!), value, text: '', supplier: c[15]!, name: c[16]!, note: c[17]! });
  payments.set(c[9]!, list);
});

interface Score {
  payments: number;
  right: number;
  wrong: number;
  asked: number;
  /** The right one was among the options of the question. */
  offered: number;
  nothing: number;
}
const empty = (): Score => ({ payments: 0, right: 0, wrong: 0, asked: 0, offered: 0, nothing: 0 });

function run(text: (one: Real) => string, half: number): Score {
  const score = empty();
  for (const [agency, list] of payments) {
    // Half of the agencies were used to write the matching. The published numbers are of the others.
    if ([...agency].reduce((sum, digit) => sum + Number(digit), 0) % 2 !== half) continue;
    const dues = invoices.get(agency) ?? [];
    const bySupplier = new Map<string, Due[]>();
    for (const due of dues) bySupplier.set(due.supplier, [...(bySupplier.get(due.supplier) ?? []), due]);
    const { links, questions } = matchPayments(list.map((one) => ({ ...one, text: text(one) })), dues);
    const linked = new Map(links.map((link) => [link.payment, link.dues]));
    const questioned = new Map(questions.map((question) => [question.payment, question.options]));
    for (const one of list) {
      const numbers = numbersOfNote(one.note);
      if (!numbers.length) continue;
      const truth = (bySupplier.get(one.supplier) ?? []).filter((due) => numbers.includes(due.number.replace(/^0+/, '')) && due.issued <= one.date);
      // Only payments whose note names invoices that are all in the files, each of them once.
      if (truth.length !== numbers.length) continue;
      const key = truth.map((due) => due.id).sort().join();
      const same = (ids: string[]) => [...ids].sort().join() === key;
      score.payments++;
      const answer = linked.get(one.id);
      const options = questioned.get(one.id);
      if (answer) score[same(answer) ? 'right' : 'wrong']++;
      else if (options) {
        score.asked++;
        if (options.some(same)) score.offered++;
      } else score.nothing++;
    }
  }
  return score;
}
const show = (name: string, score: Score) => {
  const part = (value: number) => `${((100 * value) / score.payments).toFixed(1)}%`;
  console.log(`${name}: ${score.payments} payments, right ${part(score.right)}, wrong ${part(score.wrong)}, asked ${part(score.asked)} (right one offered in ${part(score.offered)}), nothing found ${part(score.nothing)}`);
  return score;
};
const modes = { named: (one: Real) => `PIX ENVIADO ${one.name.slice(0, 25)}`, bare: () => 'PAGAMENTO DE BOLETO' };
const only = Object.keys(modes).find((name) => process.argv.includes(`--${name}`));
const halves = process.argv.includes('--final') || process.argv.includes('--save') ? [0, 1] : [0];
const result: Record<string, Score> = {};
for (const half of halves) for (const [name, text] of Object.entries(modes)) if (!only || only === name) result[`${name}${half ? '' : 'Tuning'}`] = show(`${half ? 'Other agencies' : 'Tuning agencies'}, ${name === 'named' ? 'name on the statement' : 'only amount and date'}`, run(text, half));
if (process.argv.includes('--save')) writeFileSync(join(import.meta.dirname, 'payments.json'), `${JSON.stringify(result, null, 2)}\n`);
