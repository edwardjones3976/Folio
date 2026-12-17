import assert from 'node:assert/strict';
import { it } from 'node:test';
import { findMessages, paginate } from '../../src/reader/pages.ts';
import { sampleBook } from '../../src/reader/sample.ts';
import { createBook, parseBook, serializeBook } from '../../src/shared/book.ts';

it('splits and merges chapters without dropping, reordering or mutating any exchange', async () => {
  const book = await sampleBook();
  const original = JSON.stringify(book.source);
  const pages = paginate(book);
  assert.deepEqual(pages.map((p) => p.chapter), [0, 0, 1, 2, 3]);
  book.chapters.splice(1, 0, { start: pages[1]!.start, title: 'Bounds' });
  assert.deepEqual(paginate(book).map((p) => p.chapter), [0, 1, 2, 3, 4]);
  book.chapters.splice(2, 1);
  const copy = await parseBook(await serializeBook(book));
  assert.deepEqual(paginate(copy).map((p) => p.chapter), [0, 1, 1, 2, 3]);
  assert.equal(JSON.stringify(copy.source), original);
  assert.deepEqual(copy.notes, book.notes);
});

it('keeps consecutive prompts, multiple answers and a leading orphan reply', async () => {
  const source = (await sampleBook()).source;
  const book = await createBook({ ...source, messages: [1, 0, 0, 1, 1].map((i) => source.messages[i]!) });
  assert.deepEqual(paginate(book), [
    { start: 0, end: 1, chapter: 0 },
    { start: 1, end: 2, chapter: 1 },
    { start: 2, end: 5, chapter: 2 },
  ]);
  assert.deepEqual(findMessages(book, paginate(book), 'index 2', 'assistant').map((m) => m.index), [0, 3, 4]);
});

it('finds quoted text, notes and speaker-only results by original page', async () => {
  const book = await sampleBook();
  const pages = paginate(book);
  const find = (q: string, speaker = '') => findMessages(book, pages, q, speaker);
  assert.equal(find('"first place" search')[0]!.page, 0);
  assert.equal(find('"first place" search', 'human').length, 0);
  assert.equal(find('', 'human').length, 5);
  assert.equal(find('HAND trace')[0]!.note, true);
  assert.equal(find('HAND trace')[0]!.index, 3);
  assert.equal(find('"while left < right:"')[0]!.page, 2);
  assert.deepEqual(find('no-such-answer'), []);
});
