import { afterEach, describe, expect, it } from 'vitest';
import { check, type Result } from '../src/check/check';
import { reais } from '../src/check/finding';
import { headline } from '../src/check/headline';
import { yearCsv } from '../src/check/year';
import { example } from '../src/example/company';
import { speak, type Language } from '../src/language';
import { readFiles } from '../src/read/files';

const run = (language: Language): Result & { headline: string; csv: string } => {
  speak(language);
  const read = readFiles(example().files.map(({ name, text }) => ({ name, bytes: new TextEncoder().encode(text) })));
  expect(read.problems).toEqual([]);
  const result = check(read);
  return { ...result, headline: headline(result), csv: yearCsv(result.years[0]!) };
};
afterEach(() => speak('en'));

describe('the example in Portuguese', () => {
  const [en, pt] = [run('en'), run('pt')];

  it('has the same findings, with the same money', () => {
    const what = (result: Result) => result.findings.map(({ level, about, money, invoices, values }) => [level, about, money, invoices, values.map((one) => one.from)]);
    expect(pt.counts).toEqual(en.counts);
    expect(what(pt).sort()).toEqual(what(en).sort());
    expect([en.headline, pt.headline]).toEqual(["14 things don't match", '14 coisas não batem']);
  });

  it('leaves nothing in English', () => {
    const texts = pt.findings.flatMap((one) => [one.title, one.todo, ...one.values.flatMap(({ label, value }) => [label, value])]).concat(pt.csv);
    const english = /\b(the|and|invoices?|orders?|paid|was|were|isn't|doesn't|hasn't|bank|bought|supplier|each|due|for|of|not|box|pack|card|fee)\b/i;
    expect(texts.filter((text) => english.test(text))).toEqual([]);
  });

  it('writes numbers the Brazilian way', () => {
    speak('pt');
    expect([reais(123_456_789), reais(-5), reais(0)]).toEqual(['R$ 1.234.567,89', '-R$ 0,05', 'R$ 0,00']);
  });
});
