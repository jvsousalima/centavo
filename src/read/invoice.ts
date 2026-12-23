import { t } from '../language';
import { read, toCents, ZERO, type Decimal } from '../tax/decimal';
import type { Tax } from '../tax/tax';
import { all, at, find, parseXml, textAt, type Node } from './xml';

export interface Company {
  /** CNPJ or CPF. */
  id: string;
  name: string;
}
export interface InvoiceTax {
  situation: string;
  class: string;
  /** Null when the situation shows no values, such as an export. */
  values: {
    base: Decimal;
    parts: Record<Tax, { rate: Decimal; cut?: Decimal; effective?: Decimal; deferred?: Decimal; value: Decimal }>;
    ibs: Decimal;
  } | null;
  regular?: { situation: string; class: string };
}
export interface InvoiceItem {
  number: number;
  code: string;
  name: string;
  /** NCM. */
  product: string;
  /** CFOP. */
  operation: string;
  unit: string;
  quantity: Decimal;
  price: Decimal;
  /** Money is in whole cents everywhere. */
  value: number;
  /** What this item weighs in the total of the invoice, with freight, insurance, discount and so on. */
  cost: number;
  /** The base of CBS and IBS that the other values of the item add up to. */
  expectedBase: number;
  order?: string;
  orderLine?: string;
  tax: InvoiceTax | null;
}
export interface Invoice {
  /** The 44 digits. */
  key: string;
  number: string;
  series: string;
  /** 55 for NF-e, 65 for NFC-e. */
  document: number;
  /** YYYY-MM-DD. */
  date: string;
  /** What the seller says it is: goods leaving or coming in. */
  direction: 'out' | 'in';
  /** 1 normal, 2 complement, 3 adjustment, 4 return. */
  purpose: string;
  seller: Company & { regime: string };
  buyer: Company;
  items: InvoiceItem[];
  total: number;
  /** The sums that the invoice states, to be checked against the items. */
  stated: { products?: number; base?: number; uf?: number; city?: number; ibs?: number; cbs?: number };
  installments: { number: string; due: string; value: number }[];
  /** The number of the bill (`fat/nFat`), when it has one. */
  bill?: string;
  authorized: boolean | null;
  file: string;
}
export interface Reading {
  invoices: Invoice[];
  /** Keys of invoices that an event cancelled. */
  cancelled: string[];
}

const money = (node: Node | undefined, ...path: string[]): number | undefined => {
  const value = read(textAt(node, ...path));
  return value ? toCents(value) : undefined;
};
const number = (node: Node | undefined, ...path: string[]): Decimal => read(textAt(node, ...path)) ?? ZERO;

export function readInvoices(source: string, file: string): Reading {
  const root = parseXml(source);
  const cancelled = find(root, 'infEvento')
    .filter((event) => ['110111', '110112'].includes(textAt(event, 'tpEvento') ?? ''))
    .flatMap((event) => textAt(event, 'chNFe') ?? []);

  const answers = new Map(find(root, 'infProt').map((answer) => [textAt(answer, 'chNFe'), textAt(answer, 'cStat')]));
  const invoices = find(root, 'infNFe').map((node) => readOne(node, file, answers));
  if (!invoices.length && !find(root, 'infEvento').length) {
    const service = find(root, 'infNFSe').length || find(root, 'InfNfse').length;
    throw new Error(service
        ? t('This is an invoice of services (NFS-e). Only invoices of goods (NF-e and NFC-e) are read', 'Esta é uma nota de serviço (NFS-e). Só notas de produto (NF-e e NFC-e) são lidas')
        : t('There is no NF-e or NFC-e in this file', 'Não há NF-e nem NFC-e neste arquivo'));
  }
  return { invoices, cancelled };
}

function readOne(node: Node, file: string, answers: Map<string | undefined, string | undefined>): Invoice {
  const head = at(node, 'ide');
  const total = at(node, 'total', 'ICMSTot');
  const taxes = at(node, 'total', 'IBSCBSTot');
  const key = (node.attributes.Id ?? '').replace(/\D/g, '');
  const date = (textAt(head, 'dhEmi') ?? textAt(head, 'dEmi') ?? '').slice(0, 10);
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error(t('The invoice has no date', 'A nota está sem data'));
  const answer = answers.get(key);
  const company = (from: Node | undefined): Company => ({
    id: textAt(from, 'CNPJ') ?? textAt(from, 'CPF') ?? textAt(from, 'idEstrangeiro') ?? '',
    name: textAt(from, 'xNome') ?? '',
  });
  const stated = {
    products: money(total, 'vProd'),
    base: money(taxes, 'vBCIBSCBS'),
    uf: money(taxes, 'gIBS', 'gIBSUF', 'vIBSUF'),
    city: money(taxes, 'gIBS', 'gIBSMun', 'vIBSMun'),
    ibs: money(taxes, 'gIBS', 'vIBS'),
    cbs: money(taxes, 'gCBS', 'vCBS'),
  };
  const items = all(node, 'det').map((one) => readItem(one, date));
  return {
    key,
    number: textAt(head, 'nNF') ?? '',
    series: textAt(head, 'serie') ?? '',
    document: Number(textAt(head, 'mod') ?? 55),
    date,
    direction: textAt(head, 'tpNF') === '0' ? 'in' : 'out',
    purpose: textAt(head, 'finNFe') ?? '1',
    seller: { ...company(at(node, 'emit')), regime: textAt(node, 'emit', 'CRT') ?? '' },
    buyer: company(at(node, 'dest')),
    items,
    total: money(total, 'vNF') ?? items.reduce((sum, item) => sum + item.cost, 0),
    stated: Object.fromEntries(Object.entries(stated).filter(([, value]) => value !== undefined)),
    installments: all(at(node, 'cobr'), 'dup').map((one) => ({
      number: textAt(one, 'nDup') ?? '',
      due: textAt(one, 'dVenc') ?? date,
      value: money(one, 'vDup') ?? 0,
    })),
    bill: textAt(node, 'cobr', 'fat', 'nFat'),
    // 100 and 150 are authorized. Without the answer of the tax office nobody can tell.
    authorized: answer === undefined ? null : answer === '100' || answer === '150',
    file,
  };
}

function readItem(node: Node, date: string): InvoiceItem {
  const product = at(node, 'prod');
  const taxes = at(node, 'imposto');
  const has = (name: string) => money(product, name) ?? 0;
  /** A tax can sit under a group whose name depends on the situation, such as ICMS00 or PISAliq. */
  const inside = (group: string, name: string): number =>
    at(taxes, group)?.children.reduce((sum, child) => sum + (child.name === name ? toCents(read(child.text) ?? ZERO) : (money(child, name) ?? 0)), 0) ?? 0;

  const value = has('vProd');
  const extras = has('vFrete') + has('vSeg') + has('vOutro') - has('vDesc');
  const importTax = money(taxes, 'II', 'vII') ?? 0;
  const icms = inside('ICMS', 'vICMS') + inside('ICMS', 'vFCP') + (money(taxes, 'ICMSUFDest', 'vICMSUFDest') ?? 0) + (money(taxes, 'ICMSUFDest', 'vFCPUFDest') ?? 0);
  const outside = inside('IPI', 'vIPI') + inside('ICMS', 'vICMSST') + inside('ICMS', 'vFCPST') + importTax;
  const old = date < '2027' ? inside('PIS', 'vPIS') + inside('COFINS', 'vCOFINS') : 0;
  const selective = date >= '2027' ? (money(taxes, 'IS', 'vIS') ?? 0) : 0;
  return {
    number: Number(node.attributes.nItem ?? 0),
    code: textAt(product, 'cProd') ?? '',
    name: textAt(product, 'xProd') ?? '',
    product: textAt(product, 'NCM') ?? '',
    operation: textAt(product, 'CFOP') ?? '',
    unit: textAt(product, 'uCom') ?? '',
    quantity: number(product, 'qCom'),
    price: number(product, 'vUnCom'),
    value,
    cost: value + extras + outside,
    expectedBase: value + extras + importTax + selective - icms - old,
    order: textAt(product, 'xPed'),
    orderLine: textAt(product, 'nItemPed'),
    tax: readTax(at(taxes, 'IBSCBS')),
  };
}

function readTax(node: Node | undefined): InvoiceTax | null {
  if (!node) return null;
  const group = at(node, 'gIBSCBS');
  const part = (place: string, name: string) => {
    const from = at(group, place);
    const cut = read(textAt(from, 'gRed', 'pRedAliq'));
    const effective = read(textAt(from, 'gRed', 'pAliqEfet'));
    const deferred = read(textAt(from, 'gDif', 'vDif'));
    return {
      rate: number(from, `p${name}`),
      value: number(from, `v${name}`),
      ...(cut ? { cut } : {}),
      ...(effective ? { effective } : {}),
      ...(deferred ? { deferred } : {}),
    };
  };
  const regular = at(group, 'gTribRegular');
  return {
    situation: textAt(node, 'CST') ?? '',
    class: textAt(node, 'cClassTrib') ?? '',
    values: group
      ? { base: number(group, 'vBC'), ibs: number(group, 'vIBS'), parts: { uf: part('gIBSUF', 'IBSUF'), city: part('gIBSMun', 'IBSMun'), cbs: part('gCBS', 'CBS') } }
      : null,
    ...(regular ? { regular: { situation: textAt(regular, 'CSTReg') ?? '', class: textAt(regular, 'cClassTribReg') ?? '' } } : {}),
  };
}
