/**
 * Builds src/tax/tables.json from the calculator that the Receita Federal published:
 *
 *   git clone https://github.com/ReceitaFederal/calculadora-rtc-regime-regular
 *   npx tsx scripts/tables.ts calculadora-rtc-regime-regular
 *
 * It runs their scripts in an empty database, in their order, and keeps what an invoice of goods needs.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const folder = process.argv[2];
if (!folder) throw new Error('Say where the calculator of the Receita Federal is');
const sql = join(folder, 'flyway', 'sql');
const db = new DatabaseSync(':memory:');

/** Flyway runs each script in a transaction, and some of them count on it. */
function run(file: string): void {
  const script = readFileSync(file, 'utf8');
  const alone = /^\s*PRAGMA\s+foreign_keys/im.test(script);
  if (!alone) db.exec('BEGIN');
  db.exec(script);
  if (!alone) db.exec('COMMIT');
}
run(join(sql, 'criacao', 'beforeMigrate.sql'));
for (const file of readdirSync(join(sql, 'criacao')).filter((name) => name.startsWith('B'))) run(join(sql, 'criacao', file));
const updates = readdirSync(join(sql, 'manutencao')).sort();
for (const file of updates) run(join(sql, 'manutencao', file));
run(join(sql, 'criacao', 'afterMigrate.sql'));

const all = <T>(query: string): T[] => db.prepare(query).all() as T[];
const dated = (from: string, to: string | null): [string, string?] => (to && to < '9999' ? [from, to] : [from]);
const number = (value: number): string => String(value);

type Row = Record<string, string | number | null>;
const taxes: Record<number, string> = { 2: 'cbs', 3: 'uf', 4: 'city' };

const rates = all<Row>('SELECT * FROM ALIQUOTA_REFERENCIA ORDER BY ALRE_TBTO_ID, ALRE_INICIO_VIGENCIA').map((row) => ({
  tax: taxes[row.ALRE_TBTO_ID as number]!,
  value: number(row.ALRE_VALOR as number),
  dates: dated(row.ALRE_INICIO_VIGENCIA as string, row.ALRE_FIM_VIGENCIA as string | null),
}));

const situations = Object.fromEntries(
  all<Row>(
    `SELECT s.* FROM SITUACAO_TRIBUTARIA s WHERE EXISTS (SELECT 1 FROM TRIBUTO_SITUACAO_TRIBUTARIA t WHERE t.TRST_SITR_ID = s.SITR_ID AND t.TRST_TBTO_ID = 2) ORDER BY SITR_CD`,
  ).map((row) => [
    row.SITR_CD as string,
    {
      name: row.SITR_DESCRICAO as string,
      values: Boolean(row.SITR_IND_GIBSCBS),
      reduced: Boolean(row.SITR_IND_GRED),
      dates: dated(row.SITR_INICIO_VIGENCIA as string, row.SITR_FIM_VIGENCIA as string | null),
    },
  ]),
);

const treatments = Object.fromEntries(
  all<Row>('SELECT * FROM TRATAMENTO_TRIBUTARIO ORDER BY TRTR_ID').map((row) => [
    row.TRTR_ID as number,
    {
      name: row.TRTR_DESCRICAO as string,
      rate: row.TRTR_EXPRESSAO_ALIQUOTA,
      effective: row.TRTR_EXPRESSAO_ALIQUOTA_EFETIVA,
      base: row.TRTR_EXPRESSAO_BASE_CALCULO,
      tax: row.TRTR_EXPRESSAO_TRIBUTO_CALCULADO,
      deferredPart: row.TRTR_EXPRESSAO_PERCENTUAL_DIFERIMENTO,
      deferred: row.TRTR_EXPRESSAO_VALOR_DIFERIMENTO,
      suspended: Boolean(row.TRTR_IN_EXIGE_GRUPO_DESONERACAO),
      notWithSuspension: Boolean(row.TRTR_IN_INCOMPATIVEL_COM_SUSPENSAO),
      unfinished: Boolean(row.TRTR_IN_POSSUI_AJUSTE),
    },
  ]),
);

const documents = all<Row>('SELECT TPDF_ID, TPDF_TIPO FROM TIPO_DFE WHERE TPDF_TIPO IN (55, 65)');
const classes: Record<string, unknown> = {};
for (const row of all<Row>(
  `SELECT c.*, s.SITR_CD, t.TRCL_TRTR_ID FROM CLASSIFICACAO_TRIBUTARIA c
   JOIN SITUACAO_TRIBUTARIA s ON s.SITR_ID = c.CLTR_SITR_ID
   JOIN TRATAMENTO_CLASSIFICACAO t ON t.TRCL_CLTR_ID = c.CLTR_ID
   WHERE EXISTS (SELECT 1 FROM TRIBUTO_SITUACAO_TRIBUTARIA x WHERE x.TRST_SITR_ID = s.SITR_ID AND x.TRST_TBTO_ID = 2)
   ORDER BY c.CLTR_CD, c.CLTR_INICIO_VIGENCIA`,
)) {
  const id = row.CLTR_ID as number;
  const code = row.CLTR_CD as string;
  if (classes[code]) throw new Error(`Two versions of ${code}: the format of the tables has to change`);
  const papers = all<Row>(`SELECT * FROM TIPO_DFE_CLASSIFICACAO WHERE TDCL_CLTR_ID = ${id}`);
  classes[code] = {
    situation: row.SITR_CD,
    name: row.CLTR_DESCRICAO,
    kind: row.CLTR_TIPO_ALIQUOTA,
    treatment: row.TRCL_TRTR_ID,
    dates: dated(row.CLTR_INICIO_VIGENCIA as string, row.CLTR_FIM_VIGENCIA as string | null),
    cuts: Object.fromEntries(
      all<Row>(`SELECT * FROM PERCENTUAL_REDUCAO WHERE PERE_CLTR_ID = ${id} AND PERE_FIM_VIGENCIA IS NULL ORDER BY PERE_TBTO_ID`).map((cut) => [
        taxes[cut.PERE_TBTO_ID as number]!,
        number(cut.PERE_VALOR as number),
      ]),
    ),
    documents: documents
      .filter((paper) => papers.some((link) => link.TDCL_TPDF_ID === paper.TPDF_ID && !link.TDCL_FIM_VIGENCIA))
      .map((paper) => paper.TPDF_TIPO),
    products: all<Row>(`SELECT * FROM NCM_APLICAVEL WHERE NCMA_CLTR_ID = ${id} ORDER BY NCMA_NCM_CD, NCMA_ID`).map((product) => {
      const except = all<Row>(`SELECT * FROM EXCECAO_NCM_APLICAVEL WHERE ENCM_NCMA_ID = ${product.NCMA_ID}`).map((other) => [
        other.ENCM_NCM_CD,
        ...dated(other.ENCM_INICIO_VIGENCIA as string, other.ENCM_FIM_VIGENCIA as string | null),
      ]);
      return [product.NCMA_NCM_CD, dated(product.NCMA_INICIO_VIGENCIA as string, product.NCMA_FIM_VIGENCIA as string | null), ...(except.length ? [except] : [])];
    }),
  };
}

/** Almost every product code is valid all the time: those go together, and the others with their dates. */
const products = all<Row>("SELECT * FROM NCM WHERE length(NCM_CD) = 8 AND (NCM_FIM_VIGENCIA IS NULL OR NCM_FIM_VIGENCIA >= '2026-01-01') ORDER BY NCM_CD");
const always = products.filter((row) => dated('', row.NCM_FIM_VIGENCIA as string | null).length === 1 && (row.NCM_INICIO_VIGENCIA as string) <= '2026-01-01');
const sometimes = products.filter((row) => !always.includes(row));
/** The ones with Imposto Seletivo from 2027 on, which this project doesn't work out. */
const selective = all<Row>(
  `SELECT AAVP_NCM_CD code FROM ALIQUOTA_AD_VALOREM_PRODUTO p JOIN ALIQUOTA_AD_VALOREM a ON a.AADV_ID = p.AAVP_AADV_ID WHERE a.AADV_TBTO_ID = 1
   UNION SELECT AARP_NCM_CD FROM ALIQUOTA_AD_REM_PRODUTO ORDER BY 1`,
).map((row) => row.code);

const version = all<Row>('SELECT * FROM VERSAO_BASE_DADO ORDER BY VRBD_ID DESC LIMIT 1')[0]!;
const tables = {
  source: 'https://github.com/ReceitaFederal/calculadora-rtc-regime-regular',
  commit: execFileSync('git', ['-C', folder, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  version: version.VRBD_VERSAO_BASE_DADO,
  date: version.VRBD_DATA,
  rates,
  situations,
  treatments,
  classes,
  products: always.map((row) => row.NCM_CD).join(''),
  productsWithDates: sometimes.map((row) => [row.NCM_CD, ...dated(row.NCM_INICIO_VIGENCIA as string, row.NCM_FIM_VIGENCIA as string | null)]),
  selective,
};
writeFileSync(join(import.meta.dirname, '..', 'src', 'tax', 'tables.json'), JSON.stringify(tables));
console.log(`Version ${version.VRBD_VERSAO_BASE_DADO}: ${Object.keys(classes).length} classifications, ${products.length} products`);
