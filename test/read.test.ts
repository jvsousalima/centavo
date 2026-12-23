import { describe, expect, it } from 'vitest';
import { text } from '../src/tax/decimal';
import { readBank } from '../src/read/bank';
import { readInvoices } from '../src/read/invoice';
import { readOrders } from '../src/read/order';
import { amount, day, parseTable } from '../src/read/table';
import { parseXml, textAt } from '../src/read/xml';

describe('numbers and dates', () => {
  it.each([
    ['1.234,56', '1234.56'],
    ['1,234.56', '1234.56'],
    ['R$ 10', '10'],
    ['-5,00', '-5.00'],
    ['5,00 D', '-5.00'],
    ['(5,00)', '-5.00'],
    ['1.234.567', '1234567'],
    ['2.500', '2.500'],
  ])('%s', (written, value) => expect(text(amount(written)!)).toBe(value));
  it('refuses what is not a number', () => expect(amount('ten')).toBeNull());
  it.each([
    ['31/12/2026', '2026-12-31'],
    ['1/2/26', '2026-02-01'],
    ['2026-12-31', '2026-12-31'],
    ['20261231120000[-3:BRT]', '2026-12-31'],
    ['31/02/2026', null],
  ])('%s', (written, value) => expect(day(written)).toBe(value));
});

describe('tables', () => {
  it('finds the separator and keeps it inside quotes', () => {
    expect(parseTable('a;b\r\n"x;1";"say ""hi"""\r\n')).toEqual([['a', 'b'], ['x;1', 'say "hi"']]);
  });
  it('reads orders with headings in Portuguese', () => {
    const [line] = readOrders('Pedido;CNPJ;Código;Descrição;Qtd;Preço unitário\n77;11.111.111/0001-11;A1;Parafuso;1.200,5;0,35', 'o.csv');
    expect(line).toMatchObject({ order: '77', supplier: '11111111000111', code: 'A1', name: 'Parafuso' });
    expect([text(line!.quantity), text(line!.price)]).toEqual(['1200.5', '0.35']);
  });
  it('says which column is missing', () => expect(() => readOrders('a;b\n1;2', 'o.csv')).toThrow(/order number/));
});

describe('bank statement', () => {
  const ofx = '<OFX><BANKACCTFROM><ACCTID>123\n</BANKACCTFROM><BANKTRANLIST><STMTTRN>\n<TRNTYPE>DEBIT\n<DTPOSTED>20261005120000\n<TRNAMT>-1500.00\n<FITID>9\n<MEMO>PIX SENT ACME\n</STMTTRN></BANKTRANLIST></OFX>';
  it('reads OFX without closing tags', () => {
    expect(readBank(ofx, 'b.ofx')).toMatchObject([{ date: '2026-10-05', value: -150000, text: 'PIX SENT ACME' }]);
  });
  it('gives the same movement the same id in two files', () => {
    expect(readBank(ofx, 'a.ofx')[0]!.id).toBe(readBank(ofx, 'b.ofx')[0]!.id);
  });
  it('reads CSV with a column for each direction', () => {
    const rows = readBank('Data;Histórico;Débito;Crédito\n01/10/2026;Saldo;;\n02/10/2026;Boleto;10,00;\n03/10/2026;Venda;;20,00', 'b.csv');
    expect(rows.map((row) => row.value)).toEqual([-1000, 2000]);
  });
});

describe('xml', () => {
  it('reads entities, prefixes and CDATA', () => {
    expect(textAt(parseXml('<?xml version="1.0"?><n:a xmlns:n="x"><n:b>A &amp; B&#33;<![CDATA[<]]></n:b></n:a>'), 'b')).toBe('A & B!<');
  });
  it.each(['<a><b></a>', '<a>', '<!DOCTYPE x><a/>', ''])('refuses %s', (source) => expect(() => parseXml(source)).toThrow());
  it('explains an invoice of services', () => expect(() => readInvoices('<CompNfse><InfNfse/></CompNfse>', 's.xml')).toThrow(/services/));
});
