import type { Book } from './book.ts';

// Only emit imported values in text nodes. Fragment IDs come from our counters.
function escapeText(value: string | number): string {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;');
}

const STYLE = `
body{max-width:40rem;margin:auto;padding:3rem clamp(1rem,5vw,4rem);background:#faf7ef;color:#183b35;
  font:1.16rem/1.65 Georgia,serif;overflow-wrap:anywhere}
header,section{border-top:2px solid;padding-block:1rem}
h1,h2{line-height:1.16;font-weight:normal;margin:.4em 0}
h1{font-size:clamp(2rem,6vw,3.75rem)}
nav,aside,header p,footer,a,h3,h4,.label{font:1rem/1.55 system-ui,sans-serif}
.label,h3,h4{color:#93422b;font-size:.82rem;font-weight:650;letter-spacing:.08em;text-transform:uppercase}
nav{margin-block:2.5rem}
li{margin-block:.4em}
a{color:inherit;text-underline-offset:.2em}
a:hover,a:focus{color:#93422b}
article{border-top:1px solid #bccac4;margin-top:1.75rem}
h4{margin:1.5rem 0 .4rem;color:#183b35}
.text,.note{white-space:pre-wrap;tab-size:4}
aside{border-left:3px solid #93422b;padding:.4rem 1rem;margin-block:1rem}
footer{border-top:1px solid;padding-top:1rem;font-size:.85rem}
@media print{
  body{background:white;color:black;padding:0;font-size:11pt}
  section{break-before:page}
  h1,h2,h3,h4{break-after:avoid}
  .back{display:none}
  a{text-decoration:none}
}`;

/** A standalone reading copy. Only the JSON file is intended for reimport. */
export function readingHtml(book: Book, includeNotes: boolean): string {
  const { source, chapters } = book;
  const notes = new Map(includeNotes ? book.notes.map((note) => [note.index, note] as const) : []);
  const parts = [`<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(source.title)} · Folio</title>
<style>${STYLE}</style></head><body>
<header>
<div class="label">Folio · Reading copy</div>
<h1 dir="auto">${escapeText(source.title)}</h1>
<p>Captured ${escapeText(source.capturedAt)} · ${source.messages.length} messages</p>
<aside>Only text displayed at capture is included. Completeness is unverified. Formatting may differ.
Images, files, artifacts and other versions are excluded.
${source.omitted ? `<strong>${escapeText(source.omitted)} previously seen ${source.omitted === 1 ? 'message was' : 'messages were'} unloaded and left out.</strong>` : ''}
${source.warnings.map((warning) => `<p dir="auto">${escapeText(warning)}</p>`).join('')}</aside>
</header>
<nav id="contents" aria-label="Contents"><h2>Contents</h2><ol>
${chapters.map((chapter, i) => `<li><a href="#chapter-${i + 1}"><bdi>${escapeText(chapter.title)}</bdi></a></li>`).join('\n')}
</ol></nav><main>`];
  let exchange = 0;
  for (const [i, chapter] of chapters.entries()) {
    const end = chapters[i + 1]?.start ?? source.messages.length;
    parts.push(`<section id="chapter-${i + 1}"><div class="label">Chapter ${i + 1}</div><h2 dir="auto">${escapeText(chapter.title)}</h2>`);
    for (let index = chapter.start; index < end; index++) {
      const { role, branch, text } = source.messages[index]!;
      if (index === chapter.start || role === 'human') {
        if (index !== chapter.start) parts.push('</article>');
        parts.push(`<article><h3>Exchange ${++exchange}</h3>`);
      }
      const version = branch ? ` · Version ${escapeText(branch.current)} of ${escapeText(branch.total)}` : '';
      const note = notes.get(index);
      parts.push(`<h4 id="message-${index + 1}">${role === 'human' ? 'Human' : 'Claude'} · ${index + 1}${version}${note?.starred ? ' · ★ Starred' : ''}</h4>`,
        text.trim() ? `<div class="text" dir="auto">${escapeText(text)}</div>` : '<em>No readable text was captured.</em>');
      if (note?.text) parts.push(`<aside><strong>Reader note</strong><div class="note" dir="auto">${escapeText(note.text)}</div></aside>`);
    }
    parts.push('</article><p class="back"><a href="#contents">Back to contents</a></p></section>');
  }
  parts.push(`</main><footer>claude.ai · Conversation <bdi>${escapeText(source.conversationId)}</bdi><br>
Source SHA-256 · <code>${escapeText(book.digest)}</code></footer></body></html>`);
  return parts.join('\n');
}
