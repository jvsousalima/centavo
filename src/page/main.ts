import '@fontsource-variable/familjen-grotesk/index.css';
import '@fontsource-variable/encode-sans/wdth.css';
import './style.css';
import { onLanguage } from './switch';
import { language, t } from '../language';
import type { Result } from '../check/check';
import { headline } from '../check/headline';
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

const paper = (from: Source): string => ({ invoice: t('Invoice', 'Nota'), order: t('Order', 'Pedido'), bank: t('Bank', 'Banco'), rules: t('Rules', 'Regras') })[from];
const LEVELS = [
  ['wrong', () => t("Doesn't match", 'Não bate')],
  ['ask', () => t('Needs an answer', 'Precisa de resposta')],
  ['note', () => t('Good to know', 'Bom saber')],
] as const;
let result: Result | null = null;
/** What is open now, to read it again in the other language. Empty means the example. */
let opened: File[] = [];
let level: Finding['level'] = 'wrong';
let example = true;
let keepLevel = false;

const worker = new Worker(new URL('./work.ts', import.meta.url), { type: 'module' });
const status = get('status');
worker.onmessage = ({ data }: MessageEvent<Reply>) => {
  document.body.classList.remove('busy');
  if ('failed' in data) return void (status.textContent = `${t("The files couldn't be read", 'Não deu para ler os arquivos')}: ${data.failed}`);
  if (!example && !data.used) {
    status.textContent = `${t('None of the files could be read.', 'Nenhum dos arquivos pôde ser lido.')} ${data.problems[0]?.reason ?? ''}`;
    return;
  }
  result = data.result;
  if (!keepLevel) level = LEVELS.find(([name]) => result!.findings.some((one) => one.level === name))?.[0] ?? 'wrong';
  keepLevel = false;
  status.textContent = example ? '' : t(`${count(data.used, 'file')} read.`, `${count(data.used, 'arquivo lido', 'arquivos lidos')}.`);
  get('back').hidden = example;
  show(data.problems);
};
worker.onerror = () => {
  document.body.classList.remove('busy');
  status.textContent = t('Something broke while reading the files. Reload the page and try with fewer of them.', 'Algo quebrou ao ler os arquivos. Recarregue a página e tente com menos deles.');
};
function start(files: Ask['files']): void {
  document.body.classList.add('busy');
  worker.postMessage({ files, language: language() } satisfies Ask, files?.map((file) => file.bytes.buffer as ArrayBuffer) ?? []);
}

/** The copies of the pad: each source on its own paper, side by side. */
function slips(finding: Finding, most: number): HTMLElement {
  const box = make('div', 'slips');
  for (const { from, label, value } of finding.values.slice(0, most)) {
    const slip = make('div', 'slip', make('span', 'from', paper(from)), make('b', '', value), make('span', 'label', label));
    slip.dataset.from = from;
    box.append(slip);
  }
  if (finding.values.length > most) box.append(make('p', 'more', `${t('and', 'e mais')} ${finding.values.length - most}${t(' more', '')}`));
  return box;
}

function show(problems: { file: string; reason: string }[]): void {
  if (!result) return;
  const { findings, counts, company } = result;
  const wrong = findings.filter((one) => one.level === 'wrong');
  get('many').textContent = headline(result, problems.length);
  get('crossed').textContent = `${company ? `${company.name}${example ? t(', a made-up company', ', uma empresa inventada') : ''}: ` : ''}${t(
    `${count(counts.purchases, 'purchase')}, ${count(counts.sales, 'sale')}, ${count(counts.orders, 'order')} and ${count(counts.movements, 'bank movement')} were crossed.`,
    `cruzei ${count(counts.purchases, 'compra')}, ${count(counts.sales, 'venda')}, ${count(counts.orders, 'pedido')} e ${count(counts.movements, 'movimento do banco', 'movimentos do banco')}.`,
  )}`;

  const top = get('top');
  // The one that shows the idea best: at least two sources, and the most money.
  const first = wrong.find((one) => new Set(one.values.map((value) => value.from)).size > 1) ?? wrong[0];
  top.replaceChildren(...(first ? [slips(first, 3), make('figcaption', '', first.title)] : []));

  get('filters').replaceChildren(
    ...LEVELS.map(([name, title]) => {
      const some = findings.filter((one) => one.level === name).length;
      const button = make('button', '', title(), make('span', '', String(some)));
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
  box.querySelector('summary')!.textContent = t(`${count(problems.length, 'file')} couldn't be read`, `${count(problems.length, 'arquivo não pôde ser lido', 'arquivos não puderam ser lidos')}`);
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
  const more = make('button', 'quiet', `${t('Show', 'Mostrar mais')} ${Math.min(PAGE, some.length - shown)}${t(' more', '')}`);
  more.type = 'button';
  more.onclick = () => list(shown + PAGE);
  get('list').append(make('li', 'rest', more));
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const money = (cents: number): string => (cents ? reais(cents).replace('R$ ', '') : '–');
const chosen = (): Year | undefined => result?.years[get<HTMLSelectElement>('which').selectedIndex];
function year(): void {
  const one = chosen();
  if (!one) return;
  const { total } = one;
  get('yearTitle').textContent = `${one.year}, ${t('month by month', 'mês a mês')}`;
  get('yearSays').textContent = t(
    `The invoices of the year show ${reais(total.cbsIn + total.ibsIn)} of CBS and IBS on purchases and ${reais(total.cbsOut + total.ibsOut)} on sales. Amounts are in reais.`,
    `As notas do ano mostram ${reais(total.cbsIn + total.ibsIn)} de CBS e IBS nas compras e ${reais(total.cbsOut + total.ibsOut)} nas vendas. Valores em reais.`,
  );
  const heads: [string, keyof Sums][] = [
    [t('Bought', 'Comprado'), 'bought'],
    [t('Sold', 'Vendido'), 'sold'],
    [t('Paid', 'Pago'), 'paid'],
    [t('Received', 'Recebido'), 'received'],
    [t('CBS on purchases', 'CBS nas compras'), 'cbsIn'],
    [t('IBS on purchases', 'IBS nas compras'), 'ibsIn'],
    [t('CBS on sales', 'CBS nas vendas'), 'cbsOut'],
    [t('IBS on sales', 'IBS nas vendas'), 'ibsOut'],
  ];
  table('months', [t('Month', 'Mês'), ...heads.map(([name]) => name)], one.months.map((month, i) => [t(MONTHS, MESES)[i]!, ...heads.map(([, key]) => money(month[key]))]), [t('Year', 'Ano'), ...heads.map(([, key]) => money(total[key]))]);
  table('suppliers', t(['Supplier', 'Invoices', 'Bought', 'Matched to a payment'], ['Fornecedor', 'Notas', 'Comprado', 'Ligado a um pagamento']), one.suppliers.slice(0, 200).map((supplier) => [supplier.name || supplier.id, String(supplier.invoices), money(supplier.bought), money(supplier.settled)]));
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
  if (!useful.length) return void (status.textContent = t('Choose XML, ZIP, CSV or OFX files.', 'Escolha arquivos XML, ZIP, CSV ou OFX.'));
  status.textContent = t(`Reading ${count(useful.length, 'file')}…`, `Lendo ${count(useful.length, 'arquivo')}…`);
  const read = await Promise.all(useful.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
  example = false;
  opened = useful;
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
  opened = [];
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
    () => (status.textContent = t("The files couldn't be opened. Try with the button.", 'Não deu para abrir os arquivos. Tente pelo botão.')),
  );
});

// The findings are written by the worker, so the papers go through it again.
onLanguage(() => {
  keepLevel = true;
  if (opened.length) void open(opened);
  else start(null);
});
start(null);
