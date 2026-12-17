import { createBook, serializeBook } from '../shared/book.ts';
import { download } from '../shared/download.ts';
import type { Snapshot } from '../shared/types.ts';
import type { TabConnection } from './connection.ts';
import { byId } from './dom.ts';

/** Confirmation is tied to the panel snapshot the user saw, including its tab. */
export function initBookDownload(connection: TabConnection, current: () => Snapshot | null, report: (s: string) => void): void {
  const dialog = byId<HTMLDialogElement>('book-confirm');
  const button = byId<HTMLButtonElement>('make-book');
  let reviewed: Snapshot | null = null;

  button.addEventListener('click', () => {
    const s = current();
    if (!s?.conversation) return;
    if (s.messages.some((m) => m.rendered && m.streaming)) {
      report('Wait for Claude to finish replying before saving a book.');
      return;
    }
    reviewed = s;
    byId('save-title').textContent = s.conversation.title;
    const skipped = s.coverage.notRenderedCount;
    byId('book-scope').textContent = [
      `Include ${s.coverage.renderedCount} loaded messages.`,
      skipped ? `Leave out ${skipped} previously seen messages.` : '',
      'The conversation may be incomplete.',
    ].join(' ');
    dialog.showModal();
  });
  byId('cancel-book').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    reviewed = null;
    byId('save-title').textContent = '';
    byId('book-scope').textContent = '';
  });
  byId('confirm-book').addEventListener('click', async () => {
    const s = reviewed;
    dialog.close();
    if (!s?.conversation) return;
    button.disabled = true;
    const changed = 'The chat changed. Review the outline and try again.';
    try {
      if (current() !== s) throw new Error(changed);
      const reply = await connection.request({ type: 'capture', revision: s.revision, conversationId: s.conversation.id });
      if (reply.type !== 'capture' || reply.source.conversationId !== s.conversation.id) throw new Error(changed);
      const book = await createBook(reply.source);
      const json = await serializeBook(book);
      if (current() !== s) throw new Error(changed);
      download(json, 'application/json', `folio-${book.digest.slice(0, 12)}.folio.json`);
      report('Book download requested. Choose Open book and select the file to read it.');
    } catch (error) {
      report(`Could not save this book. ${(error as Error).message}`);
    } finally {
      button.disabled = false;
    }
  });
}
