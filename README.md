# Centavo

Centavo crosses the invoices, the orders and the bank statement of a Brazilian company, works out the new taxes (CBS and IBS) again with the official tables, and shows **only what doesn't match**.

**Try it:** https://centavo-check.vercel.app, in English and in [Brazilian Portuguese](https://centavo-check.vercel.app/?lang=pt) (it opens with a made-up company, and your files never leave your browser)

![Three overlapping papers, one from the invoice and two from the bank, show that an invoice of R$ 7,814.00 was paid twice. Below them starts the list of the 14 things that don't match](docs/preview.jpg)

## What it finds

- **Invoices:** items that don't add up, an access key that belongs to another invoice, an invoice made out to another company, the same purchase billed twice.
- **Taxes:** CBS and IBS with the wrong rate, cut or base, and a tax classification that isn't for that product.
- **Orders:** a price above the agreed one, more than what was ordered, things that nobody ordered.
- **Payments:** paid twice, paid above the value, paid without an invoice, paid after the invoice was cancelled, due and not paid.

Each finding shows what each paper says, how much money is at stake and what to do. When two invoices fit a payment equally well, it asks instead of choosing.

It also puts together the **year**: bought, sold, paid, received, CBS and IBS month by month, and the total of each supplier, on the page or as CSV.

## What it reads

| | |
| --- | --- |
| Invoices | XML of NF-e and NFC-e, also in ZIP, and the events that cancel them |
| Orders | CSV with order, product, quantity and price. It knows the usual names of the columns in Portuguese and English |
| Bank | OFX or CSV |

It takes the company from the invoices: it is the one that shows up in most of them.

## How close it is

### Payments

The federal government publishes its invoices and its payments, and the note of a payment often says which invoice it settles. I hid the note, let Centavo find the invoice, and compared. These are 21,939 payments for goods in October 2026, from agencies that I didn't use to write the matching:

| On the statement | Right | Wrong | Asked | Found nothing |
| --- | --- | --- | --- | --- |
| Name of the supplier, amount and date | **72.7%** | 1.8% | 22.1% | 3.4% |
| Only amount and date | 38.4% | 3.4% | 54.1% | 4.1% |

When it asked, the right invoice was among the options in 78% of the cases with the name and in 63% without it.

What these numbers don't say:

- The government doesn't publish a bank statement. I made the text of each payment from the name of who was paid, cut at 25 letters.
- The right answer comes from a note that somebody typed, and a program read it. Some of them may be wrong.
- Only payments whose invoices are all in the public files count.
- A public agency isn't a small company. Yours may do better or worse.

### Taxes

The rules follow the [calculator](https://github.com/ReceitaFederal/calculadora-rtc-regime-regular) that the Receita Federal published in November 2026. Sixteen of its own test cases for goods pass here, to the cent.

I also sent 1,000 made-up items to its site, once. **945 came back the same**: 647 with the same numbers and 298 refused for the same reason. Of the other 55, 52 are what you get if the site uses rates for 1 December 2026 that aren't in the published tables. I didn't find out why the other 3 are different. The site stopped answering me when I tried more items, and the calculator is still a beta.

### The example

The made-up company has 15 mistakes planted among 257 papers and bank movements. A test demands that all of them are found and nothing else is.

## What it doesn't do

- Invoices of services (NFS-e) aren't read yet.
- It leaves out Imposto Seletivo, fuel with a single tax and the special rates of sales to the government.
- The official tables have rates only for 2026. From 2027 on it takes the rate that is on the invoice and checks the rest.
- It doesn't recalculate ICMS, IPI, PIS or COFINS.
- It doesn't ask the tax office whether an invoice exists.
- It isn't a tax return and doesn't replace an accountant.

## Run it every night

The same check runs on a folder, without a browser. It needs Node 24 or newer.

```sh
git clone https://github.com/jvsousalima/centavo
cd centavo
npm install
npm run check -- path/to/folder --year year.csv
```

It ends with 0 when everything matches, 1 when something doesn't or a file couldn't be read, and 2 when there were no invoices to check, so a scheduled task can send you a warning. `--json` prints everything for another program to read, and `--company <CNPJ>` says which company is yours.

To try it with the made-up company:

```sh
npx tsx scripts/example.ts
npm run check -- example
```

## Inside

| | |
| --- | --- |
| [`src/read`](src/read) | Reads XML, CSV, OFX and ZIP. A broken file is reported and the rest goes on |
| [`src/tax`](src/tax) | The official tables and formulas, with exact decimals |
| [`src/check`](src/check) | Crosses the papers and writes the findings |
| [`src/page`](src/page) | The page, and a worker that checks away from it |
| [`bench`](bench) | The comparisons above. Only totals are saved: the public files have names of people |

```sh
npm test
npm run dev
```

When the Receita Federal publishes new tables, `npx tsx scripts/tables.ts <their repository>` builds [`tables.json`](src/tax/tables.json) again.

The payments and invoices come from the [Portal da Transparência](https://portaldatransparencia.gov.br/download-de-dados) (CGU). The tables and formulas are from the Receita Federal, under [their MIT license](src/tax/LICENSE-receita-federal.txt). Neither has anything to do with this project.

MIT license.
