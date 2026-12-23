#!/usr/bin/env node
/**
 * Checks a folder of papers from the command line, for a script or a scheduled task:
 *
 *   npm run check -- <folder> [--company <CNPJ>] [--json] [--year <file.csv>]
 *
 * It ends with 1 when something doesn't match or a file couldn't be read, and with 2 when there was nothing to
 * check, so whatever runs it can send a warning. Silence never means that nobody looked.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { check } from './check/check';
import { headline } from './check/headline';
import { count, reais } from './check/finding';
import { yearCsv } from './check/year';
import { readFiles } from './read/files';

const words = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = words.indexOf(`--${name}`);
  return i < 0 ? undefined : words.splice(i, 2)[1];
};
const company = option('company')?.replace(/\D/g, '');
const yearFile = option('year');
const json = words.includes('--json');
const folder = words.find((word) => !word.startsWith('--'));
if (!folder) {
  console.error('Usage: npm run check -- <folder> [--company <CNPJ>] [--json] [--year <file.csv>]');
  process.exit(2);
}
if (!existsSync(folder)) {
  console.error(`There is no ${folder}`);
  process.exit(2);
}

const list = (path: string): string[] => (statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => list(join(path, name))) : /\.(xml|csv|txt|ofx|zip)$/i.test(path) ? [path] : []);
const read = readFiles(list(folder).map((path) => ({ name: relative(folder, path) || path, bytes: new Uint8Array(readFileSync(path)) })));
const result = check(read, company);
const wrong = result.findings.filter((one) => one.level === 'wrong');

if (json) console.log(JSON.stringify({ ...result, problems: read.problems }, null, 2));
else {
  const { counts } = result;
  console.log(`${result.company?.name ?? 'No company'}: ${count(counts.purchases, 'purchase')}, ${count(counts.sales, 'sale')}, ${count(counts.orders, 'order')}, ${count(counts.movements, 'bank movement')}`);
  console.log(`${headline(result, read.problems.length)}\n`);
  for (const [level, heading] of [['wrong', "Doesn't match"], ['ask', 'Needs an answer'], ['note', 'Good to know']] as const) {
    const some = result.findings.filter((one) => one.level === level);
    if (!some.length) continue;
    console.log(`${heading} (${some.length})`);
    for (const one of some) {
      console.log(`  ${reais(one.money).padStart(14)}  ${one.title}`);
      for (const { from, label, value } of one.values) console.log(`${' '.repeat(18)}${from}: ${label}: ${value}`);
    }
    console.log();
  }
  for (const { file, reason } of read.problems) console.log(`Not read: ${file}. ${reason}`);
}
if (yearFile && result.years[0]) writeFileSync(yearFile, `\uFEFF${yearCsv(result.years[0])}`);
process.exitCode = result.counts.purchases + result.counts.sales === 0 ? 2 : wrong.length || read.problems.length ? 1 : 0;
