import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createBook } from '../../src/shared/book.ts';
import { readingHtml } from '../../src/shared/reading-export.ts';

const payload = '</title><script>throw 1</script><img src="https://example.invalid/">&';

async function example() {
  const book = await createBook({
    conversationId: 'synthetic-book',
    title: 'A local book ' + payload,
    capturedAt: '2026-12-17T00:00:00.000Z',
    omitted: 2,
    warnings: ['Hidden text ' + payload],
    messages: [
      { role: 'assistant', text: 'An earlier answer 🧭', branch: null },
      { role: 'human', text: 'What about x < 3?\n    x += 1', branch: null },
      { role: 'assistant', text: '', branch: null },
      { role: 'assistant', text: payload, branch: { current: 1, total: 3 } },
      { role: 'human', text: 'Continue', branch: null },
    ],
  });
  book.chapters.splice(1, 1);
  book.chapters[0]!.title = 'Edited title ' + payload;
  book.notes.push({ index: 3, text: 'Personal annotation ' + payload, starred: true });
  return book;
}

describe('standalone reading copy', () => {
  it('keeps chronology, chapter boundaries, capture limits, branch and source information', async () => {
    const book = await example();
    const original = JSON.stringify(book);
    const html = readingHtml(book, false);
    assert.match(html, /Completeness is unverified/);
    assert.match(html, /2 previously seen messages were unloaded and left out/);
    assert.match(html, /Hidden text &lt;/);
    assert.ok(html.includes(book.source.capturedAt) && html.includes(book.source.conversationId) && html.includes(book.digest));
    assert.deepEqual([...html.matchAll(/<section id="chapter-(\d+)"/g)].map((m) => m[1]), ['1', '2']);
    assert.ok(html.includes('href="#chapter-1"><bdi>Edited title'));
    assert.match(html, /Exchange 1.*Claude · 1.*earlier answer 🧭.*Exchange 2.*Human · 2.*x &lt; 3\?\n    x \+= 1.*Claude · 3.*No readable text.*Claude · 4 · Version 1 of 3.*id="chapter-2".*Exchange 3.*Human · 5/s);
    assert.equal(JSON.stringify(book), original);
  });

  it('leaves both notes and stars out unless explicitly included', async () => {
    const book = await example();
    assert.doesNotMatch(readingHtml(book, false), /Personal annotation|Starred|Reader note/);
    assert.match(readingHtml(book, true), /Claude · 4[^<]*★ Starred.*Reader note.*Personal annotation &lt;/s);
  });

  it('escapes imported text in every context and permits only local fragments', async () => {
    const html = readingHtml(await example(), true);
    assert.match(html, /Content-Security-Policy.*default-src 'none'/);
    assert.doesNotMatch(html, /<script|<img|<link|<iframe|<object|<base|href="(?!#)|url\(|@import/i);
    assert.equal(html.match(/&lt;\/title&gt;&lt;script&gt;/g)?.length, 7);
    assert.ok(html.includes('&gt;&amp;'));
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) assert.ok(html.includes(`id="${id}"`));
  });
});
