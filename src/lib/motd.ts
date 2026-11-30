import { parseColor, parseMiniMessage, type Segment } from "./minimessage.ts";

/**
 * Turns what a game server sends as its "message of the day" into safe coloured text segments.
 * Understands the old section-sign codes (§a, §l, §x§r§r§g§g§b§b), JSON text components (colour, bold, nested "extra") and,
 * for servers that show it raw, MiniMessage tags and &-codes. Only validated colours ever come out (no HTML, no CSS).
 */
const MAX_TEXT = 400;

const sectionToAmp = (t: string): string =>
  t.replace(/§x((?:§[0-9a-fA-F]){6})/g, (_m, h: string) => "&#" + h.replace(/§/g, ""))
    .replace(/§([0-9a-fk-orA-FK-OR])/g, "&$1");

function textToSegments(text: string): Segment[] {
  return parseMiniMessage(sectionToAmp(text).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ""));
}

interface Style { color?: string; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean }
const flag = (v: unknown): boolean | undefined => (v === true || v === "true" ? true : v === false || v === "false" ? false : undefined);

function walk(node: unknown, inherit: Style, out: Segment[], depth: number): void {
  if (depth > 12) return;
  if (typeof node === "string") { for (const s of textToSegments(node)) out.push(merge(s, inherit)); return; }
  if (Array.isArray(node)) { for (const n of node) walk(n, inherit, out, depth + 1); return; }
  if (!node || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  const mine: Style = {
    color: typeof o.color === "string" ? (parseColor(o.color) ?? inherit.color) : inherit.color,
    bold: flag(o.bold) ?? inherit.bold, italic: flag(o.italic) ?? inherit.italic,
    underline: flag(o.underlined) ?? inherit.underline, strike: flag(o.strikethrough) ?? inherit.strike,
  };
  if (typeof o.text === "string") for (const s of textToSegments(o.text)) out.push(merge(s, mine));
  if (Array.isArray(o.extra)) for (const e of o.extra) walk(e, mine, out, depth + 1);
}
const merge = (s: Segment, st: Style): Segment => ({
  text: s.text, color: s.color ?? st.color, bold: s.bold || st.bold || undefined, italic: s.italic || st.italic || undefined,
  underline: s.underline || st.underline || undefined, strike: s.strike || st.strike || undefined,
});

/** `description` is a string or a JSON text component. */
export function motdSegments(description: unknown): Segment[] {
  const out: Segment[] = [];
  walk(description, {}, out, 0);
  let left = MAX_TEXT;
  const capped: Segment[] = [];
  for (const s of out) { if (left <= 0) break; const t = s.text.slice(0, left); left -= t.length; if (t) capped.push({ ...s, text: t }); }
  return capped;
}
