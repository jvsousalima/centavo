import { keyDigit } from '../check/invoice';
import { t } from '../language';
import { add, cents, decimal, multiply, round, text, toCents, type Decimal } from '../tax/decimal';
import { TAXES, workOut, type Tax, type Worked } from '../tax/tax';

/**
 * A made-up cafe with a year of papers. The mistakes are put in on purpose and listed in `planted`, so a
 * test can demand that all of them are found and nothing else is. The check digits of every CNPJ are wrong
 * on purpose too: none of them can belong to a real company.
 */
export interface Example {
  files: { name: string; text: string }[];
  planted: { title: RegExp; level: 'wrong' | 'ask' }[];
}
interface Party {
  id: string;
  name: string;
}
interface Thing {
  code: string;
  /** In the language in use. */
  name: string;
  product: string;
  situation: string;
  class: string;
  unit: string;
}
interface Line {
  thing: Thing;
  quantity: string;
  price: string;
}
interface Change {
  /** Works on the finished numbers, to plant a mistake. */
  taxes?: (parts: Worked, line: Line) => Worked;
  thing?: Partial<Thing>;
  total?: number;
  key?: (key: string) => string;
}
interface Made {
  key: string;
  number: number;
  date: string;
  total: number;
  installments: { due: string; value: number }[];
  seller: Party;
  buyer: Party;
}

/** Works out the two check digits and then changes the last one. */
export function impossibleId(root: string): string {
  const base = `${root}0001`;
  const digit = (digits: string): number => {
    let sum = 0;
    for (let i = digits.length - 1, weight = 2; i >= 0; i--, weight = weight === 9 ? 2 : weight + 1) sum += Number(digits[i]) * weight;
    return sum % 11 < 2 ? 0 : 11 - (sum % 11);
  };
  const first = digit(base);
  return `${base}${first}${(digit(base + first) + 5) % 10}`;
}
const party = (root: string, name: string): Party => ({ id: impossibleId(root), name });

const US = party('90000001', 'Mare Mansa Cafe Ltda');
const FARM = party('90000002', 'Fazenda Grota Funda Ltda');
const DAIRY = party('90000003', 'Laticinio Serra do Vento Ltda');
const PAPER = party('90000004', 'Embalagens Dois Riachos Ltda');
const CLEAN = party('90000005', 'Higiene Farol Ltda');
const MACHINE = party('90000006', 'Vapor e Grao Maquinas Ltda');
const HOTEL = party('90000007', 'Pousada Pedra do Sal Ltda');
const OFFICE = party('90000008', 'Escritorio Sete Coqueiros Ltda');
const SCHOOL = party('90000009', 'Instituto Federal do Litoral Inventado');
const OTHER = party('90000010', 'Padaria Rua de Cima Ltda');

const thing = (code: string, [en, pt]: [string, string], product: string, unit: string, situation = '000', cls = '000001'): Thing => ({
  code,
  get name() {
    return t(en, pt);
  },
  product,
  get unit() {
    return t(unit, UNITS[unit] ?? unit);
  },
  situation,
  class: cls,
});
/** The units as the invoices of each language would write them. */
const UNITS: Record<string, string> = { BAG: 'SACA', BUCKET: 'BALDE', BOX: 'CX', PACK: 'PCT', BALE: 'FARDO', UNIT: 'UN' };
const COFFEE = thing('CF-60', ['Green coffee, 60 kg bag', 'Café verde, saca de 60 kg'], '09011110', 'BAG', '200', '200003');
const HONEY = thing('HN-05', ['Honey, 5 kg', 'Mel, 5 kg'], '04090000', 'BUCKET', '200', '200034');
const MILK = thing('MK-12', ['Milk, box of 12', 'Leite, caixa com 12'], '04012010', 'BOX', '200', '200003');
const CUPS = thing('CP-100', ['Cups, pack of 100', 'Copos, pacote com 100'], '39241000', 'PACK');
const BAGS = thing('BG-250', ['Paper bags, pack of 250', 'Sacos de papel, pacote com 250'], '48194000', 'PACK');
const NAPKINS = thing('NP-50', ['Printed boxes, pack of 50', 'Caixas impressas, pacote com 50'], '48195000', 'PACK');
const PAPER_ROLL = thing('TP-64', ['Toilet paper, bale of 64', 'Papel higiênico, fardo com 64'], '48181000', 'BALE', '200', '200035');
const SOAP = thing('SP-12', ['Bar soap, box of 12', 'Sabonete em barra, caixa com 12'], '34011900', 'BOX', '200', '200035');
const ESPRESSO = thing('EM-2', ['Espresso machine, 2 groups', 'Máquina de espresso, 2 grupos'], '85167100', 'UNIT');
const ROASTED = thing('RC-1', ['Roasted coffee, 1 kg', 'Café torrado, 1 kg'], '09012100', 'KG', '200', '200003');
const GIFT = thing('GB-1', ['Chocolate gift box', 'Caixa de bombons'], '18069000', 'BOX');
const MUG = thing('MG-1', ['Mug with the logo', 'Caneca com a marca'], '69120000', 'UNIT');

const escape = (value: string): string => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const after = (date: string, days: number): string => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

function invoice(number: number, date: string, seller: Party, buyer: Party, lines: Line[], more: { order?: string; days?: number[]; change?: Change } = {}): { xml: string; made: Made } {
  const { change = {}, days = [28] } = more;
  const sums = { products: 0, base: ZERO_CENTS, cbs: ZERO_CENTS, uf: ZERO_CENTS, city: ZERO_CENTS };
  const NAMES: Record<Tax, [string, string]> = { uf: ['gIBSUF', 'IBSUF'], city: ['gIBSMun', 'IBSMun'], cbs: ['gCBS', 'CBS'] };
  const items = lines.map((line, i) => {
    const one = { ...line.thing, ...change.thing };
    const value = round(multiply(decimal(line.quantity), decimal(line.price)), 2);
    const icms = round(multiply(value, decimal('0.2')), 2);
    const pis = round(multiply(value, decimal('0.0165')), 2);
    const cofins = round(multiply(value, decimal('0.076')), 2);
    const base = [icms, pis, cofins].reduce<Decimal>((left, tax) => add(left, { n: -tax.n, s: tax.s }), value);
    // The original classification gives the numbers even when the one written on the invoice is wrong.
    const answer = workOut({ product: line.thing.product, situation: line.thing.situation, class: line.thing.class, base }, date);
    if (answer.refused || !answer.worked) throw new Error(`The example has an item that the official tables refuse: ${line.thing.name}, ${answer.refused}`);
    const taxes = change.taxes ? change.taxes(answer.worked, line) : answer.worked;
    sums.products += toCents(value);
    sums.base = add(sums.base, taxes.base);
    for (const tax of TAXES) sums[tax] = add(sums[tax], taxes.parts[tax].value);
    const group = (tax: Tax): string => {
      const [place, name] = NAMES[tax];
      const { rate, cut, value: owed } = taxes.parts[tax];
      return `<${place}><p${name}>${text(rate, 4)}</p${name}>${cut ? `<gRed><pRedAliq>${text(cut.cut, 4)}</pRedAliq><pAliqEfet>${text(cut.effective, 4)}</pAliqEfet></gRed>` : ''}<v${name}>${text(owed, 2)}</v${name}></${place}>`;
    };
    return `<det nItem="${i + 1}"><prod><cProd>${one.code}</cProd><xProd>${escape(one.name)}</xProd><NCM>${one.product}</NCM><CFOP>5102</CFOP><uCom>${one.unit}</uCom><qCom>${text(decimal(line.quantity), 4)}</qCom><vUnCom>${text(decimal(line.price), 4)}</vUnCom><vProd>${text(value, 2)}</vProd>${more.order ? `<xPed>${more.order}</xPed>` : ''}</prod><imposto><ICMS><ICMS00><vICMS>${text(icms, 2)}</vICMS></ICMS00></ICMS><PIS><PISAliq><vPIS>${text(pis, 2)}</vPIS></PISAliq></PIS><COFINS><COFINSAliq><vCOFINS>${text(cofins, 2)}</vCOFINS></COFINSAliq></COFINS><IBSCBS><CST>${one.situation}</CST><cClassTrib>${one.class}</cClassTrib><gIBSCBS><vBC>${text(taxes.base, 2)}</vBC>${group('uf')}${group('city')}<vIBS>${text(taxes.ibs, 2)}</vIBS>${group('cbs')}</gIBSCBS></IBSCBS></imposto></det>`;
  });
  const total = change.total ?? sums.products;
  const digits = `25${date.slice(2, 4)}${date.slice(5, 7)}${seller.id}55001${String(number).padStart(9, '0')}1${String((number * 7919) % 100_000_000).padStart(8, '0')}`;
  const whole = `${digits}${keyDigit(digits)}`;
  const key = change.key ? change.key(whole) : whole;
  const each = Math.floor(total / days.length);
  const installments = days.map((wait, i) => ({ due: after(date, wait), value: i ? each : total - each * (days.length - 1) }));
  const who = (tag: string, one: Party, extra = ''): string => `<${tag}><CNPJ>${one.id}</CNPJ><xNome>${escape(one.name)}</xNome>${extra}</${tag}>`;
  const money = (value: number): string => text(cents(value), 2);
  const xml = `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><NFe><infNFe Id="NFe${key}" versao="4.00"><ide><cUF>25</cUF><mod>55</mod><serie>1</serie><nNF>${number}</nNF><dhEmi>${date}T09:00:00-03:00</dhEmi><tpNF>1</tpNF><tpAmb>2</tpAmb><finNFe>1</finNFe></ide>${who('emit', seller, '<CRT>3</CRT>')}${who('dest', buyer)}${items.join('')}<total><ICMSTot><vProd>${money(sums.products)}</vProd><vNF>${money(total)}</vNF></ICMSTot><IBSCBSTot><vBCIBSCBS>${text(sums.base, 2)}</vBCIBSCBS><gIBS><gIBSUF><vIBSUF>${text(sums.uf, 2)}</vIBSUF></gIBSUF><gIBSMun><vIBSMun>${text(sums.city, 2)}</vIBSMun></gIBSMun><vIBS>${text(add(sums.uf, sums.city), 2)}</vIBS></gIBS><gCBS><vCBS>${text(sums.cbs, 2)}</vCBS></gCBS></IBSCBSTot></total><cobr>${installments.map((one, i) => `<dup><nDup>${String(i + 1).padStart(3, '0')}</nDup><dVenc>${one.due}</dVenc><vDup>${money(one.value)}</vDup></dup>`).join('')}</cobr></infNFe></NFe><protNFe><infProt><chNFe>${key}</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>`;
  return { xml, made: { key, number, date, total, installments, seller, buyer } };
}
const ZERO_CENTS: Decimal = { n: 0n, s: 2 };

export function example(): Example {
  const files: Example['files'] = [];
  const planted: Example['planted'] = [];
  const orders = [t('Order;Line;Supplier ID;Supplier;Code;Product;Unit;Quantity;Unit price;Date', 'Pedido;Item;CNPJ;Fornecedor;Código;Produto;Unidade;Quantidade;Preço unitário;Data')];
  const bank: { date: string; value: number; text: string }[] = [];
  let order = 400;

  const plant = (level: 'wrong' | 'ask', title: RegExp): void => void planted.push({ level, title });
  const file = (one: { xml: string; made: Made }, folder: string): Made => {
    files.push({ name: `${folder}/${one.made.date}-${one.made.number}.xml`, text: one.xml });
    return one.made;
  };
  const place = (supplier: Party, date: string, lines: Line[]): string => {
    const number = String(++order);
    lines.forEach((line, i) => orders.push([number, i + 1, supplier.id, supplier.name, line.thing.code, line.thing.name, line.thing.unit, line.quantity.replace('.', ','), line.price.replace('.', ','), date.split('-').reverse().join('/')].join(';')));
    return number;
  };
  /** Banks cut names short, and these too. */
  const pix = (one: Party): string => `${t('PIX SENT', 'PIX ENVIADO')} ${one.name.toUpperCase().slice(0, 22)}`.trim();
  const pay = (made: Made, more: { skip?: number[]; text?: string; value?: (value: number) => number; late?: number } = {}): void =>
    made.installments.forEach((one, i) => {
      if (more.skip?.includes(i)) return;
      bank.push({ date: after(one.due, more.late ?? 0), value: -(more.value?.(one.value) ?? one.value), text: more.text ?? pix(made.seller) });
    });
  const receive = (made: Made, rate = 0, text = `${t('PIX RECEIVED', 'PIX RECEBIDO')} ${made.buyer.name.toUpperCase().slice(0, 22)}`): void =>
    made.installments.forEach((one) => bank.push({ date: one.due, value: one.value - Math.round(one.value * rate), text }));

  for (let month = 1; month <= 11; month++) {
    const on = (day: number): string => `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    // Coffee, every month.
    const bags = `${4 + (month % 3)}`;
    const coffee: Line[] = [{ thing: COFFEE, quantity: bags, price: `${1890 + month * 7}.50` }];
    const coffeeOrder = place(FARM, on(2), coffee);
    if (month === 6) {
      plant('wrong', /^Green coffee, 60 kg bag cost more than ordered$/);
      pay(file(invoice(2100 + month, on(5), FARM, US, [{ ...coffee[0]!, price: '2058.00' }], { order: coffeeOrder }), 'purchases'));
    } else if (month === 9) {
      const made = file(invoice(2100 + month, on(5), FARM, US, coffee, { order: coffeeOrder }), 'purchases');
      pay(made);
      plant('wrong', /^Invoice 2109 may have been paid twice$/);
      bank.push({ date: after(made.installments[0]!.due, 6), value: -made.total, text: pix(FARM) });
    } else pay(file(invoice(2100 + month, on(5), FARM, US, coffee, { order: coffeeOrder }), 'purchases'));

    // Milk and honey.
    const dairy: Line[] = [
      { thing: MILK, quantity: `${20 + month}`, price: '58.90' },
      { thing: HONEY, quantity: `${2 + (month % 4)}`, price: '212.40' },
    ];
    const dairyOrder = place(DAIRY, on(3), dairy);
    if (month === 4) {
      plant('wrong', /^Invoice 7704: CBS on Honey, 5 kg is wrong$/);
      const whole = (parts: Worked, line: Line): Worked => {
        if (line.thing !== HONEY) return parts;
        const value = round(multiply(parts.base, decimal('0.009')), 2);
        return { ...parts, parts: { ...parts.parts, cbs: { rate: decimal('0.9'), value } } };
      };
      pay(file(invoice(7700 + month, on(6), DAIRY, US, dairy, { order: dairyOrder, change: { taxes: whole } }), 'purchases'));
    } else if (month === 7) {
      plant('wrong', /^Nobody ordered Chocolate gift box$/);
      pay(file(invoice(7700 + month, on(6), DAIRY, US, [...dairy, { thing: GIFT, quantity: '6', price: '74.90' }], { order: dairyOrder }), 'purchases'));
    } else pay(file(invoice(7700 + month, on(6), DAIRY, US, dairy, { order: dairyOrder }), 'purchases'));

    // Packaging, every other month, in two installments.
    if (month % 2) {
      const paper: Line[] = [
        { thing: CUPS, quantity: '30', price: '21.35' },
        { thing: BAGS, quantity: `${8 + month}`, price: '96.20' },
        { thing: NAPKINS, quantity: '10', price: '64.75' },
      ];
      const paperOrder = place(PAPER, on(8), paper);
      const days = [30, 60];
      if (month === 3) {
        plant('wrong', /^Cups, pack of 100 was billed again after the order was complete$/);
        pay(file(invoice(512, on(11), PAPER, US, paper, { order: paperOrder, days }), 'purchases'));
        pay(file(invoice(513, on(19), PAPER, US, [paper[0]!], { order: paperOrder }), 'purchases'));
      } else if (month === 5) {
        plant('wrong', /^Invoice 525 was due and isn't on the statement$/);
        pay(file(invoice(525, on(11), PAPER, US, paper, { order: paperOrder, days }), 'purchases'), { skip: [1] });
      } else if (month === 9) {
        plant('wrong', /^Invoice 549: the items don't add up to the total$/);
        const right = paper.reduce((sum, line) => sum + toCents(multiply(decimal(line.quantity), decimal(line.price))), 0);
        pay(file(invoice(549, on(11), PAPER, US, paper, { order: paperOrder, days, change: { total: right + 18_000 } }), 'purchases'));
      } else pay(file(invoice(500 + month * 5, on(11), PAPER, US, paper, { order: paperOrder, days }), 'purchases'));
    }

    // Cleaning, without orders.
    const clean: Line[] = [
      { thing: PAPER_ROLL, quantity: `${3 + (month % 2)}`, price: '89.90' },
      { thing: SOAP, quantity: `${5 + (month % 5)}`, price: '34.60' },
    ];
    const number = 30_100 + month * 3;
    if (month === 2) {
      plant('wrong', /^Invoice 30106 was paid R\$ 270\.00 above its value$/);
      pay(file(invoice(number, on(13), CLEAN, US, clean), 'purchases'), { text: `BOLETO ${CLEAN.name.toUpperCase()} NF ${number}`, value: (value) => value + 27_000 });
    } else if (month === 8) {
      plant('wrong', new RegExp(`^Invoice ${number}: classification 200003 isn't for product code 34011900$`));
      pay(file(invoice(number, on(13), CLEAN, US, [clean[1]!], { change: { thing: { class: '200003' } } }), 'purchases'));
    } else if (month === 10) {
      plant('wrong', new RegExp(`^Invoice ${number} has an access key that doesn't belong to it$`));
      pay(file(invoice(number, on(13), CLEAN, US, clean, { change: { key: (key) => key.slice(0, 43) + ((Number(key[43]) + 3) % 10) } }), 'purchases'));
    } else pay(file(invoice(number, on(13), CLEAN, US, clean), 'purchases'), { text: `BOLETO ${CLEAN.name.toUpperCase()} NF ${number}` });

    // What it sells to other companies.
    const sell = (n: number, day: number, buyer: Party, lines: Line[]): Made => file(invoice(n, on(day), US, buyer, lines), 'sales');
    receive(sell(1000 + month * 3, 9, HOTEL, [{ thing: ROASTED, quantity: `${38 + month}`, price: '71.90' }, { thing: MUG, quantity: '12', price: `${32 + month}.50` }]));
    const office = sell(1001 + month * 3, 15, OFFICE, [{ thing: ROASTED, quantity: `${12 + month}`, price: '74.50' }, { thing: GIFT, quantity: `${month + 3}`, price: '118.00' }]);
    if (month === 10) plant('wrong', /^Escritorio Sete Coqueiros Ltda hasn't paid invoice 1031$/);
    else receive(office);
    // Federal agencies keep 5.85% and pay it to the government.
    if (month % 3 === 0) receive(sell(1002 + month * 3, 20, SCHOOL, [{ thing: ROASTED, quantity: `${60 + month}`, price: '69.80' }]), 0.0585, 'TED INSTITUTO FEDERAL DO LITORAL');

    bank.push({ date: on(5), value: -1_486_000, text: t('PAYROLL', 'FOLHA DE PAGAMENTO') }, { date: on(10), value: -540_000, text: t('RENT', 'ALUGUEL') }, { date: on(28), value: -8_990, text: t('BANK FEE', 'TARIFA BANCARIA') });
    for (const day of [7, 14, 21, 28]) bank.push({ date: on(day), value: 1_180_000 + ((month * 7919 + day * 104_729) % 390_000), text: t('CARD SALES', 'VENDAS CARTAO') });
  }

  // The machine, in three installments.
  const machine: Line[] = [{ thing: ESPRESSO, quantity: '1', price: '13740.00' }];
  pay(file(invoice(88, '2026-03-16', MACHINE, US, machine, { order: place(MACHINE, '2026-03-12', machine), days: [30, 60, 90] }), 'purchases'));

  plant('wrong', /^Invoice 91 was cancelled and still paid$/);
  const filter: Line[] = [{ thing: thing('FL-1', ['Water filter for the machine', 'Filtro de água da máquina'], '85167100', 'UNIT'), quantity: '2', price: '318.45' }];
  const cancelled = file(invoice(91, '2026-08-04', MACHINE, US, filter, { order: place(MACHINE, '2026-08-03', filter) }), 'purchases');
  pay(cancelled);
  const again = invoice(92, '2026-08-05', MACHINE, US, [{ ...filter[0]!, price: '309.00' }], { order: place(MACHINE, '2026-08-05', [{ ...filter[0]!, price: '309.00' }]) });
  pay(file(again, 'purchases'));
  files.push({ name: `purchases/cancelled-${cancelled.number}.xml`, text: `<procEventoNFe><evento><infEvento><chNFe>${cancelled.key}</chNFe><tpEvento>110111</tpEvento><detEvento><descEvento>Cancelamento</descEvento></detEvento></infEvento></evento></procEventoNFe>` });

  plant('wrong', /^Invoice 95 is for another company$/);
  file(invoice(95, '2026-09-22', MACHINE, OTHER, [{ ...filter[0]!, price: '402.10' }]), 'purchases');

  plant('wrong', /^A payment to Vapor e Grao Maquinas Ltda has no invoice$/);
  bank.push({ date: '2026-10-19', value: -128_500, text: pix(MACHINE) });

  // Two suppliers, the same amount, and a payment that doesn't say whose it is.
  plant('ask', /^R\$ 742\.00 fits 2 invoices\. Which one is it\?$/);
  const repair: Line[] = [{ thing: thing('RP-1', ['Steam valve', 'Válvula de vapor'], '85167100', 'UNIT'), quantity: '1', price: '742.00' }];
  const crate: Line[] = [{ thing: thing('CR-1', ['Shipping crates', 'Caixas de transporte'], '48194000', 'PACK'), quantity: '7', price: '106.00' }];
  file(invoice(97, '2026-11-03', MACHINE, US, repair, { order: place(MACHINE, '2026-11-02', repair), days: [45] }), 'purchases');
  file(invoice(561, '2026-11-04', PAPER, US, crate, { order: place(PAPER, '2026-11-02', crate), days: [44] }), 'purchases');
  bank.push({ date: '2026-12-18', value: -74_200, text: t('BOLETO PAID', 'BOLETO PAGO') });

  bank.push({ date: '2026-12-20', value: 1_204_350, text: t('CARD SALES', 'VENDAS CARTAO') });
  bank.sort((a, b) => a.date.localeCompare(b.date) || a.value - b.value || a.text.localeCompare(b.text));
  const inside = bank.filter((one) => one.date <= '2026-12-20');
  files.push({ name: 'orders.csv', text: orders.join('\r\n') });
  files.push({
    name: 'bank.ofx',
    text: `OFXHEADER:100\r\nDATA:OFXSGML\r\n\r\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>000\r\n<ACCTID>00000-0\r\n</BANKACCTFROM><BANKTRANLIST>\r\n${inside
      .map((one, i) => `<STMTTRN>\r\n<TRNTYPE>${one.value < 0 ? 'DEBIT' : 'CREDIT'}\r\n<DTPOSTED>${one.date.replaceAll('-', '')}120000[-3:BRT]\r\n<TRNAMT>${text(cents(one.value), 2)}\r\n<FITID>${i + 1}\r\n<MEMO>${one.text}\r\n</STMTTRN>`)
      .join('\r\n')}\r\n</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`,
  });
  return { files, planted };
}
