/**
 * Sends made-up items to the calculator that the Receita Federal keeps online and compares every number
 * and every refusal with what this project says.
 *
 *   npx tsx bench/official.ts [items] [--save]
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cents, compare, decimal, read, text, type Decimal } from '../src/tax/decimal';
import tables from '../src/tax/tables.json';
import { TAXES, tablesOf, workOut, type Answer, type Tax, type TaxItem } from '../src/tax/tax';

const SITE = 'https://piloto-cbs.tributos.gov.br/servico/calculadora-consumo/api/calculadora';
const wanted = Number(process.argv.find((word) => /^\d+$/.test(word)) ?? 1000);
const EACH = 100;

/** Always the same items, so a difference can be looked at again. */
let seed = 20261223;
const random = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;

type Class = { situation: string; documents: number[]; products: [string][]; treatment: number };
const classes = Object.entries(tables.classes as unknown as Record<string, Class>);
const forGoods = classes.filter(([, one]) => one.documents.includes(55));
const suspended = new Set(Object.entries(tables.treatments).filter(([, one]) => one.suspended).map(([id]) => Number(id)));
const allProducts = tables.products.match(/.{8}/g)!;

function productFor(one: Class): string {
  if (!one.products.length || random() < 0.12) return pick(allProducts);
  const prefix = pick(one.products)[0];
  const fitting = allProducts.filter((code) => code.startsWith(prefix));
  return fitting.length ? pick(fitting) : prefix.padEnd(8, '0');
}
function value(): Decimal {
  const size = 10 ** (1 + random() * 6);
  let whole = Math.max(1, Math.round(size * (0.1 + random())));
  // One in three lands exactly on half a cent of IBS, where rounding rules differ.
  if (random() < 0.33) whole = Math.floor(whole / 1000) * 1000 + 500;
  return cents(whole);
}
function item(year: number): TaxItem {
  const [code, one] = random() < 0.92 ? pick(forGoods) : pick(classes);
  const chosen: TaxItem = {
    product: random() < 0.02 ? pick(['99999999', '1234', '00000000', '00']) : productFor(one),
    situation: random() < 0.03 ? pick(Object.keys(tables.situations)) : one.situation,
    class: random() < 0.02 ? '999999' : code,
    base: value(),
  };
  if (suspended.has(one.treatment) ? random() < 0.95 : random() < 0.03) {
    const [regular, other] = pick(forGoods);
    chosen.regular = random() < 0.6 ? { situation: '000', class: '000001' } : { situation: other.situation, class: regular };
    if (random() < 0.6 && other.products.length && chosen.regular.class === regular) chosen.product = productFor(other);
  }
  if (year >= 2027 && random() < 0.98) {
    const rate = (top: number, places: number) => decimal((random() * top).toFixed(places));
    chosen.rates = random() < 0.5 ? { cbs: decimal('8.8'), uf: decimal('0.05'), city: decimal('0.05') } : { cbs: rate(12, 4), uf: rate(9, 4), city: rate(4, 2) };
  }
  return chosen;
}

interface Theirs {
  nObj: number;
  estadoItem: string;
  erros?: { code: string }[];
  tribCalc?: { IBSCBS: { gIBSCBS?: Record<string, unknown> } };
}
const number = (given: unknown): Decimal | null => read(given as string | undefined);
const same = (ours: Decimal | undefined, theirs: unknown): boolean => {
  const other = number(theirs);
  return ours ? other !== null && compare(ours, other) === 0 : other === null;
};

/** What is different, in words, or nothing. */
function difference(ours: Answer, theirs: Theirs): string | undefined {
  const refused = theirs.erros?.map((error) => error.code).join(',');
  if (ours.refused === 'unfinished') return theirs.estadoItem === 'NAO_IMPLEMENTADO' ? undefined : `unfinished, they say ${theirs.estadoItem} ${refused}`;
  if (ours.refused || refused) return ours.refused === refused ? undefined : `${ours.refused ?? 'worked out'}, they say ${refused ?? 'worked out'}`;
  const group = theirs.tribCalc?.IBSCBS.gIBSCBS as Record<string, any> | undefined;
  if (!ours.worked || !group) return !ours.worked && !group ? undefined : 'only one of them has values';
  const { base, parts, ibs, regular } = ours.worked;
  if (!same(base, group.vBC)) return `base ${text(base, 2)}, they say ${group.vBC}`;
  if (!same(ibs, group.vIBS)) return `IBS ${text(ibs, 2)}, they say ${group.vIBS}`;
  const names: Record<Tax, [string, string]> = { cbs: ['gCBS', 'CBS'], uf: ['gIBSUF', 'IBSUF'], city: ['gIBSMun', 'IBSMun'] };
  for (const tax of TAXES) {
    const [place, name] = names[tax];
    const part = parts[tax];
    const other = group[place];
    if (!other) return `${name} missing`;
    if (!same(part.rate, other[`p${name}`])) return `${name} rate ${text(part.rate)}, they say ${other[`p${name}`]}`;
    if (!same(part.value, other[`v${name}`])) return `${name} ${text(part.value)}, they say ${other[`v${name}`]}`;
    if (!same(part.cut?.cut, other.gRed?.pRedAliq) || !same(part.cut?.effective, other.gRed?.pAliqEfet)) return `${name} cut differs`;
    if (!same(part.deferred?.part, other.gDif?.pDif) || !same(part.deferred?.value, other.gDif?.vDif)) return `${name} deferral differs`;
    const reg = group.gTribRegular;
    if (!same(regular?.[tax].effective, reg?.[`pAliqEfetReg${name}`]) || !same(regular?.[tax].value, reg?.[`vTribReg${name}`])) return `${name} regular tax differs`;
  }
  return undefined;
}

interface Batch {
  date: string;
  items: TaxItem[];
}
const batches: Batch[] = [];
for (let made = 0; made < wanted; made += EACH) {
  const year = random() < 0.6 ? 2026 : 2027;
  const date = `${year}-${String(1 + Math.floor(random() * 12)).padStart(2, '0')}-${String(1 + Math.floor(random() * 28)).padStart(2, '0')}`;
  batches.push({ date, items: Array.from({ length: Math.min(EACH, wanted - made) }, () => item(year)) });
}

async function ask({ date, items }: Batch): Promise<Theirs[]> {
  const body = {
    id: 'centavo-test',
    versao: '1.0.0',
    dhFatoGerador: `${date}T10:00:00-03:00`,
    municipio: 2507507,
    uf: 'PB',
    tpDoc: 55,
    itens: items.map((one, i) => ({
      numero: i + 1,
      ncm: one.product,
      cst: one.situation,
      cClassTrib: one.class,
      baseCalculo: text(one.base, 2),
      ...(one.regular ? { tributacaoRegular: { cst: one.regular.situation, cClassTrib: one.regular.class } } : {}),
      ...(one.rates ? { aliquotasNominais: { cbs: text(one.rates.cbs), ibsEstadual: text(one.rates.uf), ibsMunicipal: text(one.rates.city) } } : {}),
    })),
  };
  const reply = await fetch(`${SITE}/observabilidade/regime-geral`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  const answer = await reply.text();
  // Their firewall answers with a page. Asking again would only bother them, so this stops for good.
  if (!reply.ok || answer.startsWith('<')) throw new Error(`The site refused (${reply.status}). Try again another day, with fewer items.`);
  return (JSON.parse(answer) as { objetos: Theirs[] }).objetos;
}

const version = (await (await fetch(`${SITE}/dados-abertos/versao`)).json()) as { versaoApp: string; versaoDb: string; dataVersaoDb: string };
console.log(`Their version ${version.versaoApp}, tables ${version.versaoDb}. Ours: ${tablesOf.version}`);

let equal = 0;
let left = 0;
let worked = 0;
let refused = 0;
const kinds = new Map<string, number>();
const wrong: string[] = [];
const waiting = [...batches];
await Promise.all(
  [1, 2, 3].map(async () => {
    for (let batch = waiting.shift(); batch; batch = waiting.shift()) {
      const answers = await ask(batch);
      batch.items.forEach((one, i) => {
        const ours = workOut(one, batch.date);
        if (ours.refused === 'selective') return void left++;
        const what = difference(ours, answers[i]!);
        if (what) wrong.push(`${batch.date} ${one.product} ${one.situation} ${one.class}${one.regular ? ` (${one.regular.situation} ${one.regular.class})` : ''} ${text(one.base, 2)}: ${what}`);
        else {
          equal++;
          if (ours.refused) refused++;
          else worked++;
          const kind = ours.refused ?? 'worked out';
          kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
        }
      });
    }
  }),
);
const compared = equal + wrong.length;
console.log(`${compared} items compared, ${equal} equal (${worked} worked out, ${refused} refused for the same reason), ${wrong.length} different. ${left} left out: Imposto Seletivo.`);
console.log(Object.fromEntries([...kinds].sort((a, b) => b[1] - a[1])));
for (const line of wrong) console.log(' ', line);
if (process.argv.includes('--save')) {
  writeFileSync(
    join(import.meta.dirname, 'official.json'),
    `${JSON.stringify({ app: version.versaoApp.split('-')[0], tables: version.versaoDb, day: new Date().toISOString().slice(0, 10), compared, equal, worked, refused, different: wrong.length, leftOut: left }, null, 2)}\n`,
  );
}
