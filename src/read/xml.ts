import { t } from '../language';

/** A small XML reader: it works the same in the page, in a worker and in Node. */
export interface Node {
  /** Without the namespace prefix. */
  name: string;
  attributes: Record<string, string>;
  children: Node[];
  text: string;
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (text: string): string =>
  text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, ten?: string, sixteen?: string, name?: string) => {
    if (name) return NAMED[name] ?? all;
    const code = ten ? Number(ten) : parseInt(sixteen!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });
const local = (name: string): string => name.slice(name.indexOf(':') + 1);

export function parseXml(source: string): Node {
  const root: Node = { name: '', attributes: {}, children: [], text: '' };
  const open: Node[] = [root];
  const piece = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE|<\/\s*([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|</gy;
  for (let part = piece.exec(source); part; part = piece.exec(source)) {
    const [all, data, close, start, attributes, alone, text] = part;
    const top = open[open.length - 1]!;
    if (data !== undefined) top.text += data;
    else if (text !== undefined) top.text += plain(text);
    else if (close !== undefined) {
      if (open.length === 1 || top.name !== local(close)) throw new Error(`${t('The file is broken near', 'O arquivo está quebrado perto de')} </${close}>`);
      open.pop();
    } else if (start !== undefined) {
      const node: Node = { name: local(start), attributes: {}, children: [], text: '' };
      for (const [, name, value] of attributes!.matchAll(/([^\s=]+)\s*=\s*("[^"]*"|'[^']*')/g)) node.attributes[local(name!)] = plain(value!.slice(1, -1));
      top.children.push(node);
      if (!alone) open.push(node);
      if (open.length > 60) throw new Error(t('The file has too many levels', 'O arquivo tem níveis demais'));
    } else if (all === '<!DOCTYPE') throw new Error(t("The file has a DOCTYPE, and an invoice doesn't", 'O arquivo tem um DOCTYPE, e uma nota não tem'));
    else if (all === '<') throw new Error(t('The file is broken', 'O arquivo está quebrado'));
  }
  if (open.length > 1) throw new Error(`${t('The file ends before', 'O arquivo termina antes de')} </${open[open.length - 1]!.name}>`);
  const first = root.children[0];
  if (!first) throw new Error(t('The file has no XML', 'O arquivo não tem XML'));
  return first;
}

/** Follows a path of names from a node. */
export function at(node: Node | undefined, ...path: string[]): Node | undefined {
  for (const name of path) node = node?.children.find((child) => child.name === name);
  return node;
}
export const all = (node: Node | undefined, name: string): Node[] => node?.children.filter((child) => child.name === name) ?? [];
export function textAt(node: Node | undefined, ...path: string[]): string | undefined {
  const text = at(node, ...path)?.text.trim();
  return text === '' ? undefined : text;
}
/** Every node with this name, however deep. */
export function find(node: Node, name: string): Node[] {
  if (node.name === name) return [node];
  return node.children.flatMap((child) => find(child, name));
}
