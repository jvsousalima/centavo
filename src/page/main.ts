import '@fontsource-variable/familjen-grotesk/index.css';
import '@fontsource-variable/encode-sans/wdth.css';
import './style.css';
import type { Result } from '../check/check';
import { count, reais, type Finding, type Source } from '../check/finding';
import { yearCsv, type Sums, type Year } from '../check/year';
import type { Ask, Reply } from './work';

const get = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
/** Everything goes in as text: names and descriptions come from files that anybody can write. */
function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...inside: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...inside);
  return element;
}

const PAPERS: Record<Source, string> = { invoice: 'Invoice', order: 'Order', bank: 'Bank', rules: 'Rules' };
const LEVELS = [
  ['wrong', "Doesn't match"],
  ['ask', 'Needs an answer'],
  ['note', 'Good to know'],
] as const;
let result: Result | null = null;
let level: Finding['level'] = 'wrong';
let example = true;

const worker = new Worker(new URL('./work.ts', import.meta.url), { type: 'module' });
const status = get('status');
worker.onmessage = ({ data }: MessageEvent<Reply>) => {
  document.body.classList.remove('busy');
  if ('failed' in data) return void (status.textContent = `The files couldn't be read: ${data.failed}`);
  if (!example && !data.used) {
    status.textContent = `None of the files could be read. ${data.problems[0]?.reason ?? ''}`;
    return;
  }
  result = data.result;
  level = LEVELS.find(([name]) => result!.findings.some((one) => one.level === name))?.[0] ?? 'wrong';
  status.textContent = example ? '' : `${count(data.used, 'file')} read.`;
  get('back').hidden = example;
  show(data.problems);
};
worker.onerror = () => {
  document.body.classList.remove('busy');
  status.textContent = 'Something broke while reading the files. Reload the page and try with fewer of them.';
};
function start(files: Ask['files']): void {
  document.body.classList.add('busy');
  worker.postMessage({ files } satisfies Ask, files?.map((file) => file.bytes.buffer as ArrayBuffer) ?? []);
}

/** The copies of the pad: each source on its own paper, side by side. */
function slips(finding: Finding, most: number): HTMLElement {
  const box = make('div', 'slips');
  for (const { from, label, value } of finding.values.slice(0, most)) {
    const slip = make('div', 'slip', make('span', 'from', PAPERS[from]), make('b', '', value), make('span', 'label', label));
    slip.dataset.from = from;
    box.append(slip);
  }
  if (finding.values.length > most) box.append(make('p', 'more', `and ${finding.values.length - most} more`));
  return box;
}

function show(problems: { file: string; reason: string }[]): void {
  if (!result) return;
  const { findings, counts, company } = result;
  const wrong = findings.filter((one) => one.level === 'wrong');
  get('many').textContent = wrong.length ? `${count(wrong.length, 'thing')} ${wrong.length === 1 ? "doesn't" : "don't"} match` : 'Everything matches';
  get('crossed').textContent = `${company ? `${company.name}${example ? ', a made-up company' : ''}: ` : ''}${count(counts.purchases, 'purchase')}, ${count(counts.sales, 'sale')}, ${count(counts.orders, 'order')} and ${count(counts.movements, 'bank movement')} were crossed.`;

  const top = get('top');
  // The one that shows the idea best: at least two sources, and the most money.
  const first = wrong.find((one) => new Set(one.values.map((value) => value.from)).size > 1) ?? wrong[0];
  top.replaceChildren(...(first ? [slips(first, 3), make('figcaption', '', first.title)] : []));

  get('filters').replaceChildren(
    ...LEVELS.map(([name, title]) => {
      const some = findings.filter((one) => one.level === name).length;
      const button = make('button', '', title, make('span', '', String(some)));
      button.type = 'button';
      button.disabled = !some;
      button.setAttribute('aria-pressed', String(name === level));
      button.onclick = () => {
        level = name;
        for (const other of get('filters').children) other.setAttribute('aria-pressed', String(other === button));
        list();
      };
      return button;
    }),
  );
  list();

  const box = get<HTMLDetailsElement>('problems');
  box.hidden = !problems.length;
  box.querySelector('summary')!.textContent = `${count(problems.length, 'file')} couldn't be read`;
  box.querySelector('ul')!.replaceChildren(...problems.slice(0, 100).map(({ file, reason }) => make('li', '', make('b', '', file), ` ${reason}`)));

  const which = get<HTMLSelectElement>('which');
  which.replaceChildren(...result.years.map((year) => make('option', '', year.year)));
  get('year').hidden = !result.years.length;
  year();
}

const PAGE = 60;
function list(shown = PAGE): void {
  const some = result!.findings.filter((one) => one.level === level);
  get('list').replaceChildren(
    ...some.slice(0, shown).map((one) =>
      make('li', '', make('div', 'what', make('b', 'money', one.money ? reais(one.money) : ''), make('h3', '', one.title), make('p', '', one.todo), ...(one.who ? [make('p', 'who', one.who)] : [])), slips(one, 6)),
    ),
  );
  if (some.length <= shown) return;
  const more = make('button', 'quiet', `Show ${Math.min(PAGE, some.length - shown)} more`);
  more.type = 'button';
  more.onclick = () => list(shown + PAGE);
  get('list').append(make('li', 'rest', more));
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const money = (cents: number): string => (cents ? reais(cents).replace('R$ ', '') : '–');
const chosen = (): Year | undefined => result?.years[get<HTMLSelectElement>('which').selectedIndex];
function year(): void {
  const one = chosen();
  if (!one) return;
  const { total } = one;
  get('yearTitle').textContent = `${one.year}, month by month`;
  get('yearSays').textContent = `The invoices of the year show ${reais(total.cbsIn + total.ibsIn)} of CBS and IBS on purchases and ${reais(total.cbsOut + total.ibsOut)} on sales. Amounts are in reais.`;
  const heads: [string, keyof Sums][] = [
    ['Bought', 'bought'],
    ['Sold', 'sold'],
    ['Paid', 'paid'],
    ['Received', 'received'],
    ['CBS on purchases', 'cbsIn'],
    ['IBS on purchases', 'ibsIn'],
    ['CBS on sales', 'cbsOut'],
    ['IBS on sales', 'ibsOut'],
  ];
  table('months', ['Month', ...heads.map(([name]) => name)], one.months.map((month, i) => [MONTHS[i]!, ...heads.map(([, key]) => money(month[key]))]), ['Year', ...heads.map(([, key]) => money(total[key]))]);
  table('suppliers', ['Supplier', 'Invoices', 'Bought', 'Matched to a payment'], one.suppliers.slice(0, 200).map((supplier) => [supplier.name || supplier.id, String(supplier.invoices), money(supplier.bought), money(supplier.settled)]));
}
function table(id: string, heads: string[], rows: string[][], last?: string[]): void {
  const row = (cells: string[], tag: 'td' | 'th' = 'td') =>
    make('tr', '', ...cells.map((cell, i) => {
      const element = make(i && tag === 'td' ? 'td' : 'th', '', cell);
      element.setAttribute('scope', tag === 'th' ? 'col' : 'row');
      if (i && tag === 'td') element.removeAttribute('scope');
      return element;
    }));
  get(id).replaceChildren(make('thead', '', row(heads, 'th')), make('tbody', '', ...rows.map((cells) => row(cells))), ...(last ? [make('tfoot', '', row(last))] : []));
}

get('which').onchange = year;
get('print').onclick = () => print();
get('csv').onclick = () => {
  const one = chosen();
  if (!one) return;
  const link = make('a');
  link.href = URL.createObjectURL(new Blob([`\uFEFF${yearCsv(one)}`], { type: 'text/csv' }));
  link.download = `centavo-${one.year}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
};

async function open(files: File[]): Promise<void> {
  const useful = files.filter((file) => /\.(xml|zip|csv|txt|ofx)$/i.test(file.name));
  if (!useful.length) return void (status.textContent = 'Choose XML, ZIP, CSV or OFX files.');
  status.textContent = `Reading ${count(useful.length, 'file')}…`;
  const read = await Promise.all(useful.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
  example = false;
  start(read);
}
const input = get<HTMLInputElement>('file');
get('choose').onclick = () => input.click();
input.onchange = () => {
  void open([...(input.files ?? [])]);
  input.value = '';
};
get('back').onclick = () => {
  example = true;
  start(null);
};

/** A folder can be dropped too. */
async function inside(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) return [await new Promise<File>((done, fail) => (entry as FileSystemFileEntry).file(done, fail))];
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  const files: File[] = [];
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((done, fail) => reader.readEntries(done, fail));
    if (!some.length) return files;
    for (const one of some) files.push(...(await inside(one)));
  }
}
let over = 0;
addEventListener('dragenter', () => document.body.classList.toggle('over', ++over > 0));
addEventListener('dragleave', () => document.body.classList.toggle('over', --over > 0));
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => {
  event.preventDefault();
  over = 0;
  document.body.classList.remove('over');
  const entries = [...(event.dataTransfer?.items ?? [])].flatMap((item) => item.webkitGetAsEntry() ?? []);
  Promise.all(entries.map(inside)).then(
    (files) => open(files.flat()),
    () => (status.textContent = "The files couldn't be opened. Try with the button."),
  );
});

start(null);
