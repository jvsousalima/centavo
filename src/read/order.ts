import { t } from '../language';
import type { Decimal } from '../tax/decimal';
import { amount, day, headings, parseTable } from './table';

export interface OrderLine {
  order: string;
  line?: string;
  /** CNPJ of the supplier, only digits. */
  supplier?: string;
  supplierName?: string;
  code: string;
  name: string;
  unit?: string;
  quantity: Decimal;
  price: Decimal;
  date?: string;
  file: string;
}

const NAMES = {
  order: ['order', 'order number', 'purchase order', 'po', 'pedido', 'numero do pedido', 'n pedido', 'no pedido', 'pedido de compra', 'ordem de compra', 'oc'],
  line: ['line', 'item', 'linha', 'item do pedido'],
  supplier: ['supplier id', 'supplier tax id', 'cnpj', 'cnpj do fornecedor', 'cnpj fornecedor'],
  supplierName: ['supplier', 'supplier name', 'vendor', 'fornecedor', 'razao social', 'nome do fornecedor'],
  code: ['code', 'sku', 'product code', 'codigo', 'codigo do produto', 'cod', 'cod produto', 'referencia'],
  name: ['product', 'description', 'product name', 'produto', 'descricao', 'descricao do produto', 'nome do produto'],
  unit: ['unit', 'unidade', 'un'],
  quantity: ['quantity', 'qty', 'quantidade', 'qtd', 'qtde', 'quant'],
  price: ['unit price', 'price', 'preco', 'preco unitario', 'valor unitario', 'vl unitario', 'vlr unitario', 'preco unit'],
  date: ['date', 'order date', 'data', 'data do pedido', 'emissao'],
};

export function readOrders(source: string, file: string): OrderLine[] {
  const rows = parseTable(source);
  const found = headings(rows, NAMES, ['order', 'quantity', 'price']);
  if (!found || (found.column.code === undefined && found.column.name === undefined)) {
    throw new Error(t('The orders need columns for the order number, the product, the quantity and the unit price', 'Os pedidos precisam de colunas para o número do pedido, o produto, a quantidade e o preço unitário'));
  }
  const { start, column } = found;
  return rows.slice(start).flatMap((cells, i): OrderLine[] => {
    const cell = (key: keyof typeof NAMES): string => (column[key] === undefined ? '' : (cells[column[key]] ?? ''));
    const quantity = amount(cell('quantity'));
    const price = amount(cell('price'));
    if (!cell('order')) return [];
    if (!quantity || !price) throw new Error(t(`Row ${start + i + 1}: the quantity or the price isn't a number`, `Linha ${start + i + 1}: a quantidade ou o preço não é um número`));
    return [
      {
        order: cell('order'),
        line: cell('line') || undefined,
        supplier: cell('supplier').replace(/\D/g, '') || undefined,
        supplierName: cell('supplierName') || undefined,
        code: cell('code'),
        name: cell('name'),
        unit: cell('unit') || undefined,
        quantity,
        price,
        date: day(cell('date')) ?? undefined,
        file,
      },
    ];
  });
}
