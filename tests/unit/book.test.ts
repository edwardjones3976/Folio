import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { createBook, MAX_BOOK_BYTES, parseBook, serializeBook } from '../../src/shared/book.ts';
import type { BookSource } from '../../src/shared/book.ts';

function capture(): BookSource {
  return {
    conversationId: 'example-123',
    title: 'Writing a parser',
    capturedAt: '2026-12-17T09:00:00.000Z',
    omitted: 3,
    warnings: ['Only the visible branch is included.'],
    messages: [
      { role: 'human', text: 'Continue', branch: null },
      { role: 'assistant', text: '  é e\u0301 \u00a0 💻\u200d📚\r\n\tif (x) {\n    <script> & "x"\n}\n', branch: { current: 2, total: 3 } },
      { role: 'human', text: 'Continue', branch: null },
      { role: 'assistant', text: '', branch: null },
    ],
  };
}

describe('Folio book v1', () => {
  it('preserves exact UTF-8 text, placeholders, revisions and independent notes on repeated messages', async () => {
    const original = capture();
    const book = await createBook(original);
    assert.deepEqual(book.chapters, [{ start: 0, title: 'Continue' }, { start: 2, title: 'Continue' }]);
    assert.equal(book.digest, createHash('sha256').update(JSON.stringify(original)).digest('hex'));
    book.chapters = [{ start: 0, title: 'Both exchanges' }];
    book.notes = [{ index: 2, text: 'Review <b>this</b> next', starred: false }, { index: 0, text: '', starred: true }];
    const json = await serializeBook(book);
    const reopened = await parseBook(json);
    assert.deepEqual(reopened, book);
    assert.deepEqual(Buffer.from(JSON.stringify(reopened.source)), Buffer.from(JSON.stringify(original)));
    assert.equal(await serializeBook(reopened), json);
  });

  it('detaches and freezes every source object on creation and import', async () => {
    const original = capture();
    const book = await createBook(original);
    original.messages[1]!.branch!.current = 1;
    original.warnings.push('Late addition');
    for (const { source } of [book, await parseBook(await serializeBook(book))]) {
      assert.deepEqual(source, capture());
      assert.throws(() => { source.title = 'Edited'; }, TypeError);
      assert.throws(() => { source.messages[1]!.text = 'Edited'; }, TypeError);
      assert.throws(() => { source.messages[1]!.branch!.current = 1; }, TypeError);
      assert.throws(() => source.messages.pop(), TypeError);
      assert.throws(() => source.warnings.pop(), TypeError);
    }
  });

  it('ignores JSON field order but detects alterations to text, identity and provenance', async () => {
    const book = await createBook(capture());
    const reorder = (value: object) => Object.fromEntries(Object.entries(value).reverse());
    const source = { ...reorder(book.source), messages: book.source.messages.map(reorder) };
    assert.deepEqual(await parseBook(JSON.stringify({ ...book, source })), book);
    for (const change of [{ title: 'New' }, { conversationId: 'different' }, { warnings: [] }, { omitted: 0 },
      { messages: book.source.messages.slice(0, 3) }]) {
      await assert.rejects(serializeBook({ ...book, source: { ...book.source, ...change } }), /checksum mismatch/);
    }
    await assert.rejects(parseBook(JSON.stringify(book).replace('Continue', 'Altered')), /checksum mismatch/);
  });

  it('retains an opening reply as its own exchange and never drops an empty prompt', async () => {
    const source = capture();
    source.messages.shift();
    source.messages[1]!.text = '';
    const book = await createBook(source);
    assert.deepEqual(book.chapters.map((c) => c.start), [0, 1]);
    assert.equal(book.chapters[1]!.title, 'Exchange 2');
    assert.deepEqual((await parseBook(await serializeBook(book))).source, source);
  });

  it('rejects malformed JSON, unsupported formats, unknown fields and invalid source data', async () => {
    const book = await createBook(capture());
    await assert.rejects(parseBook('{secret'), /not valid JSON/);
    for (const value of [null, [], {}, { ...book, format: 'other' }, { ...book, version: 2 },
      { ...book, digest: 42 }, { ...book, ['__proto__']: {} }]) {
      await assert.rejects(parseBook(JSON.stringify(value)));
    }
    const message = capture().messages[1]!;
    for (const patch of [
      { conversationId: '../malicious' }, { capturedAt: '2026-02-30T00:00:00.000Z' }, { omitted: -1 },
      { title: ' ' }, { warnings: [''] }, { messages: [] }, { messages: [null] }, { messages: [{ ...message, text: ' \t' }] },
      { messages: [{ ...message, text: 42 }] }, { messages: [{ ...message, role: 'system' }] },
      { messages: [{ ...message, url: 'other' }] }, { messages: [{ ...message, branch: { current: 4, total: 3 } }] },
    ]) {
      await assert.rejects(createBook({ ...capture(), ...patch } as BookSource));
    }
  });

  it('rejects invalid chapter boundaries, duplicate notes, overlong edits and bad types before export', async () => {
    const book = await createBook(capture());
    for (const starts of [[], [2], [0, 1], [0, 2, 2], [0, 2, 0], [0, 4], [0, 0.5]]) {
      const chapters = starts.map((start) => ({ start, title: 'Section' }));
      await assert.rejects(serializeBook({ ...book, chapters }));
    }
    const note = { index: 0, text: 'A note', starred: false };
    for (const change of [
      { chapters: [{ start: 0, title: 'x'.repeat(201) }] }, { chapters: [{ start: 0, title: ' ' }] },
      { notes: [note, note] }, { notes: [{ ...note, index: 4 }] }, { notes: [{ ...note, starred: 'yes' }] },
      { notes: [{ ...note, text: 'x'.repeat(2001) }] }, { notes: [{ ...note, other: true }] },
    ]) {
      await assert.rejects(parseBook(JSON.stringify({ ...book, ...change })));
    }
  });

  it('bounds file bytes and record count and round-trips 500 messages', async () => {
    const source = capture();
    source.messages = Array.from({ length: 500 }, (_, i) => source.messages[i % 4]!);
    const book = await createBook(source);
    assert.equal(book.chapters.length, 250);
    assert.deepEqual((await parseBook(await serializeBook(book))).source, source);
    await assert.rejects(createBook({ ...source, messages: Array(5001).fill(source.messages[0]) }), /5,000/);
    const largeMessage = { ...source.messages[0]!, text: 'x'.repeat(100_000) };
    await assert.rejects(createBook({ ...source, messages: Array(100).fill(largeMessage) }), /8 MiB/);
    await assert.rejects(parseBook('é'.repeat(MAX_BOOK_BYTES / 2 + 1)), /8 MiB/);
  });
});
