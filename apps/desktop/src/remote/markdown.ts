import { Marked, type Tokens } from "marked";

const escapeHtml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Transcripts and files can quote anything: raw HTML shows as text, only web links stay links. */
const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }: Tokens.HTML | Tokens.Tag) {
      return escapeHtml(text);
    },
    link({ href, tokens }: Tokens.Link) {
      const label = this.parser.parseInline(tokens);
      return /^https?:/i.test(href.trim())
        ? `<a href="${escapeHtml(href.trim())}" target="_blank" rel="noreferrer">${label}</a>`
        : label;
    },
    image({ text }: Tokens.Image) {
      return escapeHtml(text);
    },
  },
});

export function markdownInto(node: HTMLElement, text: string): HTMLElement {
  node.innerHTML = md.parse(text, { async: false });
  return node;
}
