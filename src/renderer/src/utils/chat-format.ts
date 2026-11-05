export type ChatBlock = { kind: 'text'; text: string } | { kind: 'code'; code: string; language: string };
export type InlinePart = { kind: 'text' | 'code' | 'strong'; text: string };
export type ProseBlock = { kind: 'paragraph'; text: string } | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; start?: number; items: { text: string; value?: number }[] };

/** Only line-based headings and flat lists; fenced code is parsed separately. */
export function proseBlocks(text: string): ProseBlock[] {
  const blocks: ProseBlock[] = []; let paragraph: string[] = [];
  let list: Extract<ProseBlock, {kind: 'list'}> | null = null;
  const flush = () => { if (paragraph.length) { blocks.push({ kind: 'paragraph', text: paragraph.join('\n') }); paragraph = []; } };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) { flush(); list = null; continue; }
    const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(line);
    if (heading) { flush(); list = null; blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] }); continue; }
    const unordered = /^ {0,3}[-+*][ \t]+(.+)$/.exec(line);
    const ordered = /^ {0,3}(\d{1,6})[.)][ \t]+(.+)$/.exec(line);
    if (unordered || ordered) {
      flush(); const isOrdered = Boolean(ordered); const value = ordered ? Number(ordered[1]) : undefined;
      if (!list || list.ordered !== isOrdered) { list = { kind: 'list', ordered: isOrdered, ...(isOrdered ? { start: value } : {}), items: [] }; blocks.push(list); }
      list.items.push({ text: unordered ? unordered[1] : ordered![2], ...(isOrdered ? { value } : {}) });
      continue;
    }
    list = null; paragraph.push(line);
  }
  flush(); return blocks;
}

/** A small text-only format. Raw HTML, images and links never become elements. */
export function chatBlocks(text: string): ChatBlock[] {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) || [];
  const blocks: ChatBlock[] = [];
  let prose = '';
  const flush = () => { if (prose) { blocks.push({ kind: 'text', text: prose }); prose = ''; } };
  for (let index = 0; index < lines.length; index += 1) {
    const opening = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)(?:\r?\n)?$/.exec(lines[index]);
    if (!opening || opening[1][0] === '`' && opening[2].includes('`')) { prose += lines[index]; continue; }
    flush();
    const marker = opening[1];
    const label = opening[2].trim().split(/\s/)[0];
    const language = /^[A-Za-z0-9_+#.-]{1,32}$/.test(label) ? label : '';
    let code = '';
    while (++index < lines.length) {
      const closing = /^ {0,3}([`~]+)[ \t]*(?:\r?\n)?$/.exec(lines[index]);
      if (closing && closing[1][0] === marker[0] && closing[1].length >= marker.length && [...closing[1]].every(char => char === marker[0])) break;
      code += lines[index];
    }
    blocks.push({ kind: 'code', code, language });
  }
  flush();
  return blocks;
}

export function inlineParts(text: string): InlinePart[] {
  const parts: InlinePart[] = []; let start = 0; let at = 0;
  const add = (kind: InlinePart['kind'], value: string) => { if (value) parts.push({ kind, text: value }); };
  while (at < text.length) {
    if (text[at] === '\\') { at += 2; continue; }
    if (text[at] === '`') {
      let end = at + 1; while (text[end] === '`') end += 1;
      const marker = text.slice(at, end); let close = text.indexOf(marker, end);
      while (close >= 0 && (text[close - 1] === '`' || text[close + marker.length] === '`')) close = text.indexOf(marker, close + marker.length);
      if (close >= 0 && !text.slice(end, close).includes('\n')) {
        add('text', text.slice(start, at)); add('code', text.slice(end, close));
        at = close + marker.length; start = at; continue;
      }
      at = end; continue;
    }
    if (text.startsWith('**', at)) {
      const close = text.indexOf('**', at + 2);
      if (close > at + 2 && !text.slice(at + 2, close).includes('\n')) {
        add('text', text.slice(start, at)); add('strong', text.slice(at + 2, close));
        at = close + 2; start = at; continue;
      }
    }
    at += 1;
  }
  add('text', text.slice(start)); return parts;
}
