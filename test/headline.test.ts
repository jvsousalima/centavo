import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Result } from '../src/check/check';
import type { Finding } from '../src/check/finding';
import { headline } from '../src/check/headline';
import { example } from '../src/example/company';

const says = (counts: Partial<Result['counts']>, levels: Finding['level'][] = [], unread = 0): string =>
  headline({ counts: { purchases: 0, sales: 0, orders: 0, movements: 0, ...counts } as Result['counts'], findings: levels.map((level) => ({ level }) as Finding) }, unread);

describe('headline', () => {
  it('never says that everything matches when there was nothing to compare', () => {
    expect(says({})).toBe('There are no invoices to check');
    expect(says({ orders: 3, movements: 9 })).toBe('There are no invoices to check');
    expect(says({ purchases: 2 })).toMatch(/Add orders or a bank statement/);
    expect(says({ purchases: 2, orders: 1 }, [], 1)).toBe("What could be read matches, but 1 file couldn't be read");
    expect(says({ purchases: 2, orders: 1 }, ['ask', 'note'])).toBe('Nothing is wrong, but 1 thing needs an answer');
    expect(says({ purchases: 2, orders: 1 }, ['note'])).toBe('Everything matches');
    expect(says({ sales: 2 }, ['wrong', 'ask'])).toBe("1 thing doesn't match");
  });
});

describe('command line', () => {
  const folder = mkdtempSync(join(tmpdir(), 'centavo-'));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const run = (...words: string[]) => spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...words], { encoding: 'utf8' });

  it('ends with 2 when there was nothing to check', () => {
    mkdirSync(join(folder, 'empty'));
    expect(run(join(folder, 'empty')).status).toBe(2);
    expect(run(join(folder, 'nowhere')).status).toBe(2);
    expect(run().status).toBe(2);
  }, 30_000);

  it('ends with 1 when something does not match or was not read, and with 0 when all is well', () => {
    for (const { name, text } of example().files) {
      mkdirSync(join(folder, 'all', name, '..'), { recursive: true });
      writeFileSync(join(folder, 'all', name), text);
    }
    const all = run(join(folder, 'all'), '--year', join(folder, 'year.csv'));
    expect(all.stdout).toContain("14 things don't match");
    expect(all.status).toBe(1);

    const good = example().files.find(({ name }) => name.startsWith('sales/'))!;
    mkdirSync(join(folder, 'good'));
    writeFileSync(join(folder, 'good', 'one.xml'), good.text);
    expect(run(join(folder, 'good')).status).toBe(0);
    writeFileSync(join(folder, 'good', 'broken.xml'), '<a><b></a>');
    expect(run(join(folder, 'good')).status).toBe(1);
  }, 30_000);
});
