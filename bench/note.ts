/** The numbers of invoices in the note of a public payment, such as "NF 2490, DE 28082026" or "DANFE NR 4209". */
const KEY = /(?:\bN\.?\s?F\.?(?:\s?-?\s?E)?S?\b|\bNFES?\b|\bNFS?\b|\bDANFES?\b|\bNOTAS?\s+FISCA(?:L|IS)\b(?:\s+ELETRONICAS?)?|INSTR\.\(S\) DE COBRANCA\(S\) NUM\.\(S\):)/g;
const LEAD = /^[\s.:\-,]*(?:N(?:R|RS|UM|UMERO|UMEROS|O|OS)?\b|N?[º°¤¿]S?|\(S\)|S\b|[\s.:\-–])*[\s.:\-]*/;
const NUMBER = /^0*(\d{1,3}(?:\.\d{3})+|\d{1,9})(?![\d/])(?:\s*(?:,|;|E\b|\/|-|\s)\s*)*/;

export function numbersOfNote(note: string): string[] {
  const found = new Set<string>();
  for (const key of note.matchAll(KEY)) {
    let rest = note.slice(key.index + key[0].length, key.index + key[0].length + 160);
    rest = rest.slice(LEAD.exec(rest)![0].length);
    for (let one = NUMBER.exec(rest); one; one = NUMBER.exec(rest)) {
      const number = one[1]!.replaceAll('.', '').replace(/^0+/, '');
      if (number) found.add(number);
      rest = rest.slice(one[0].length);
    }
  }
  return [...found];
}
