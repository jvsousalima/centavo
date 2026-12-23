/** Writes the made-up company to the folder `example`, to try the command line with: npx tsx scripts/example.ts */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { example } from '../src/example/company';

const folder = join(import.meta.dirname, '..', 'example');
rmSync(folder, { recursive: true, force: true });
for (const { name, text } of example().files) {
  mkdirSync(dirname(join(folder, name)), { recursive: true });
  writeFileSync(join(folder, name), text);
}
