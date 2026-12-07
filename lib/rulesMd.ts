// A deliberately small Markdown reader for the LOADQ rules (Règlement). It understands only
// what that document uses: # headings, paragraphs, **bold**, *italic*, - bullets, 1. numbered
// items, - [ ] / - [x] checkboxes and | pipe | tables. No HTML, no links — the text is shown
// as text, never injected. The SAME file lives in the driver app (lib/rulesMd.ts) so the
// tablet, the website and the app render the rules identically; change one, change both.

export type Span = { t: string; b?: boolean; i?: boolean };
export type Block =
  | { k: "h"; level: number; text: Span[] }
  | { k: "p"; text: Span[] }
  | { k: "ul" | "ol"; items: { text: Span[]; check?: boolean | null }[] }
  | { k: "table"; head: Span[][]; rows: Span[][][] };

export function inline(s: string): Span[] {
  const out: Span[] = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*/g;
  let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: s.slice(last, m.index) });
    if (m[1] !== undefined) {
      // italic inside bold, e.g. ***x*** is rare; bold wins
      out.push({ t: m[1], b: true });
    } else out.push({ t: m[2], i: true });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: s.slice(last) });
  return out.length ? out : [{ t: "" }];
}

const cells = (line: string) =>
  line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => inline(c.trim()));

export function parse(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) { blocks.push({ k: "h", level: h[1].length, text: inline(h[2]) }); i++; continue; }

    if (/^\s*\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const head = cells(line); const rows: Span[][][] = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) { rows.push(cells(lines[i])); i++; }
      blocks.push({ k: "table", head, rows });
      continue;
    }

    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: { text: Span[]; check?: boolean | null }[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i]) && /^\s*\d+\.\s+/.test(lines[i]) === ordered) {
        let t = lines[i].replace(/^\s*([-*]|\d+\.)\s+/, "");
        let check: boolean | null = null;
        const c = /^\[( |x|X)\]\s+/.exec(t);
        if (c) { check = c[1] !== " "; t = t.slice(c[0].length); }
        items.push({ text: inline(t), check });
        i++;
      }
      blocks.push({ k: ordered ? "ol" : "ul", items });
      continue;
    }

    // Always take the current line (a stray "|" line with no table under it would otherwise
    // match nothing and loop forever), then keep going until a different block starts.
    const para: string[] = [line.trim()]; i++;
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*\||\s*([-*]|\d+\.)\s+)/.test(lines[i])) {
      para.push(lines[i].trim()); i++;
    }
    blocks.push({ k: "p", text: inline(para.join(" ")) });
  }
  return blocks;
}
