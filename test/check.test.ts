import { describe, expect, it } from 'vitest';
import { check } from '../src/check/check';
import { example } from '../src/example/company';
import { readFiles } from '../src/read/files';

const { files, planted } = example();
const read = readFiles(files.map(({ name, text }) => ({ name, bytes: new TextEncoder().encode(text) })));
const result = check(read);

describe('the made-up company', () => {
  it('is read whole', () => {
    expect(read.problems).toEqual([]);
    expect(result.company?.name).toBe('Mare Mansa Cafe Ltda');
  });
  it.each(planted.map((one) => [String(one.title), one] as const))('finds %s', (_, one) => {
    expect(result.findings.filter((found) => found.level === one.level && one.title.test(found.title))).toHaveLength(1);
  });
  it('finds nothing else', () => {
    const others = result.findings.filter((found) => found.level !== 'note' && !planted.some((one) => one.title.test(found.title)));
    expect(others.map((found) => `${found.title} | ${found.values.map((value) => `${value.label}: ${value.value}`).join(' | ')}`)).toEqual([]);
  });
});
