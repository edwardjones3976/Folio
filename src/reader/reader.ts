// The reader has no extension API dependency. It can open directly from dist/.
import { MAX_BOOK_BYTES, parseBook, serializeBook } from '../shared/book.ts';
import type { Book } from '../shared/book.ts';
import { download } from '../shared/download.ts';
import { readingHtml } from '../shared/reading-export.ts';
import { parseQuery } from '../shared/search.ts';
import { NOTE_MAX, TITLE_MAX } from '../shared/storage.ts';
import { arrowNavigation, byId, formatDate, h } from '../sidepanel/dom.ts';
import { findMessages, paginate } from './pages.ts';
import type { BookPage } from './pages.ts';
import { sampleBook } from './sample.ts';

type View = 'book' | 'conversation' | 'study';
let book: Book;
let pages: BookPage[];
let page = 0;
let view: View = 'book';
let dirty = false;
let revision = 0;

const file = byId<HTMLInputElement>('book-file');
const query = byId<HTMLInputElement>('query');
const speaker = byId<HTMLSelectElement>('speaker');
const list = byId('chapters');
const reading = byId('reading');
const editor = byId<HTMLDialogElement>('edit');
const value = byId<HTMLTextAreaElement>('value');
const htmlDialog = byId<HTMLDialogElement>('html-dialog');
const includeNotes = byId<HTMLInputElement>('include-notes');

function notice(message = ''): void {
  byId('notice').textContent = message;
}

function setDirty(state: boolean): void {
  dirty = state;
  revision++;
  byId('save-copy').textContent = dirty ? 'Save copy *' : 'Save copy';
}

window.addEventListener('beforeunload', (event) => {
  if (dirty) {
    event.preventDefault();
    event.returnValue = true;
  }
});

async function openBook(load: () => Promise<Book>): Promise<void> {
  const request = ++revision;
  try {
    const candidate = await load();
    if (request !== revision || (dirty && !confirm('Discard unsaved changes and open another book?'))) return;
    book = candidate;
    pages = paginate(book);
    setDirty(false);
    notice();
    byId('welcome').hidden = true;
    for (const id of ['workspace', 'modes', 'save-copy', 'export']) byId(id).hidden = false;
    const { source } = book;
    byId('source-label').textContent = source.conversationId === 'folio-example' ? 'Sample book' : 'Claude · Local book';
    byId('book-title').textContent = source.title;
    const coverage = source.omitted || source.warnings.length ? 'Partial' : 'Loaded text only';
    byId('scope').textContent = `${source.messages.length} messages · ${source.conversationId === 'folio-example' ? 'Example' : coverage}`;
    byId<HTMLDetailsElement>('source').open = false;
    byId('source-details').replaceChildren(
      h('p', { text: 'Completeness is unverified. Text and spacing may differ from the page. No files, images or alternative versions.' }),
      source.omitted ? h('p', { text: `${source.omitted} previously seen messages were unloaded and omitted.` }) : '',
      ...source.warnings.map((text) => h('p', { text, dir: 'auto' })),
      h('p', { text: `Captured ${formatDate(source.capturedAt)} · ${source.conversationId}` }),
      h('code', { text: `Source SHA-256 · ${book.digest}` }),
    );
    query.value = '';
    speaker.value = '';
    page = 0;
    show('book');
  } catch (error) {
    if (request === revision) notice(`Could not open this file. ${(error as Error).message}`);
  }
}

for (const id of ['choose', 'open-file']) byId(id).onclick = () => file.click();
byId('sample').onclick = () => void openBook(sampleBook);
file.onchange = () => {
  const selected = file.files?.[0];
  file.value = '';
  if (selected) void openBook(async () => {
    if (selected.size > MAX_BOOK_BYTES) throw new Error('Choose a Folio JSON book up to 8 MiB.');
    return parseBook(new TextDecoder('utf-8', { fatal: true }).decode(await selected.arrayBuffer()));
  });
};

byId('save-copy').onclick = async () => {
  const version = revision;
  try {
    const json = await serializeBook(book);
    if (revision !== version) return notice('The book changed. Save the new copy again.');
    download(json, 'application/json', `folio-${book.digest.slice(0, 12)}-copy.folio.json`);
    setDirty(false);
    notice('Download requested. Check the file is saved before closing this tab.');
  } catch (error) {
    notice(`Could not save this book. ${(error as Error).message}`);
  }
};
byId('export').onclick = () => {
  includeNotes.checked = false;
  htmlDialog.showModal();
};
byId('cancel-export').onclick = () => htmlDialog.close();
byId('export-html').onclick = () => {
  htmlDialog.close();
  download(readingHtml(book, includeNotes.checked), 'text/html;charset=utf-8', `folio-${book.digest.slice(0, 12)}.html`);
  notice('Reading copy requested. Save a JSON copy to keep your edits in Folio.');
};

function show(mode: View, target?: number): void {
  view = mode;
  for (const id of ['book', 'conversation', 'study']) {
    byId(id + '-view').setAttribute('aria-pressed', String(id === mode));
  }
  drawContents();
  drawPage();
  const focus = target === undefined ? byId('heading') : byId('message-' + target);
  focus.focus({ preventScroll: true });
  focus.scrollIntoView({ block: 'start' });
  if (window.innerWidth > 760 && target === undefined) window.scrollTo(0, 0);
}

function go(next: number, target?: number): void {
  if (!pages[next]) return;
  page = next;
  show('book', target);
}

/** Locate just the first term in the original whitespace, even in long code blocks. */
function revealTerm(index: number, inNote: boolean): void {
  const term = parseQuery(query.value)[0];
  if (!term) return;
  const block = byId('message-' + index).querySelector(inNote ? '.note' : '.prose');
  const node = block?.lastChild;
  if (!(node instanceof Text)) return;
  const pattern = term.split(' ').map((word) => word.replace(/[.*+?^${}()[\]\\|]/g, '\\$&')).join('\\s+');
  const match = new RegExp(pattern, 'iu').exec(node.data);
  if (!match) return;
  const mark = h('mark', { text: match[0] });
  node.replaceWith(node.data.slice(0, match.index), mark, node.data.slice(match.index + match[0].length));
  mark.scrollIntoView({ block: 'center' });
}

function drawContents(): void {
  const entries = document.createDocumentFragment();
  const label = byId('list-label');
  if (query.value.trim() || speaker.value) {
    const matches = findMessages(book, pages, query.value, speaker.value);
    label.textContent = matches.length ? `${matches.length} matches` : 'No matches';
    for (const match of matches) {
      const role = book.source.messages[match.index]!.role === 'human' ? 'You' : 'Claude';
      const button = h('button', { class: 'hit' },
        h('small', { text: `Page ${match.page + 1} · ${role}${match.note ? ' · Note' : ''}` }),
        h('span', { text: match.excerpt, dir: 'auto' }));
      button.onclick = () => {
        go(match.page, match.index);
        revealTerm(match.index, match.note);
      };
      entries.append(button);
    }
  } else {
    label.textContent = 'Contents';
    let chapter = 0;
    for (const [i, item] of pages.entries()) {
      if (book.chapters[chapter]?.start !== item.start) continue;
      const button = h('button', { 'aria-current': view === 'book' && page >= i && pages[page]!.chapter === chapter ? 'page' : null },
        h('small', { text: String(chapter + 1).padStart(2, '0') }),
        h('span', { text: book.chapters[chapter]!.title, dir: 'auto' }));
      button.onclick = () => go(i);
      entries.append(button);
      chapter++;
    }
  }
  list.replaceChildren(entries);
  const active = list.querySelector<HTMLElement>('[aria-current]');
  if (active && (active.offsetTop < list.scrollTop || active.offsetTop + active.offsetHeight > list.scrollTop + list.clientHeight)) {
    list.scrollTop = active.offsetTop;
  }
}

query.oninput = speaker.onchange = () => drawContents();
arrowNavigation(list, 'button');

function edit(label: string, original: string, kind: 'chapter' | 'note', apply: (text: string) => void): void {
  byId('edit-label').textContent = label;
  value.maxLength = kind === 'chapter' ? TITLE_MAX : NOTE_MAX;
  value.value = original;
  value.setCustomValidity('');
  value.oninput = () => value.setCustomValidity('');
  byId<HTMLFormElement>('editor').onsubmit = (event) => {
    event.preventDefault();
    if (kind === 'chapter' && !value.value.trim()) {
      value.setCustomValidity('Give the chapter a title.');
      value.reportValidity();
      return;
    }
    editor.close();
    apply(value.value);
  };
  editor.showModal();
  value.select();
}
byId('cancel').onclick = () => editor.close();
editor.onclose = () => {
  value.value = '';
  byId<HTMLFormElement>('editor').onsubmit = null;
};

function changeChapter(): void {
  setDirty(true);
  pages = paginate(book);
  notice('Chapters updated. The captured messages are unchanged.');
  show('book');
}

byId('rename').onclick = () => {
  const chapter = book.chapters[pages[page]!.chapter]!;
  edit('Chapter title', chapter.title, 'chapter', (title) => {
    chapter.title = title.trim();
    changeChapter();
  });
};
byId('split').onclick = () => {
  const { start, chapter } = pages[page]!;
  edit('New chapter title', '', 'chapter', (title) => {
    book.chapters.splice(chapter + 1, 0, { start, title: title.trim() });
    changeChapter();
  });
};
byId('merge').onclick = () => {
  const chapter = pages[page]!.chapter;
  if (!chapter || !confirm('Remove this chapter title and add its pages to the previous chapter?')) return;
  book.chapters.splice(chapter, 1);
  changeChapter();
};

function annotate(index: number, text: string, starred: boolean, focus: string): void {
  book.notes = book.notes.filter((n) => n.index !== index);
  if (starred || text.trim()) book.notes.push({ index, text, starred });
  setDirty(true);
  notice('Study marks updated. Save a copy to keep them.');
  drawContents();
  drawPage();
  (reading.querySelector<HTMLElement>(`#message-${index} .${focus}`) ?? byId('heading')).focus();
}

function message(index: number, pageIndex: number, note?: Book['notes'][number]): HTMLElement {
  const { role, text, branch } = book.source.messages[index]!;
  const starred = note?.starred ?? false;
  const star = h('button', { class: 'star plain', 'aria-pressed': String(starred), 'aria-label': 'Star message ' + (index + 1), text: starred ? '★' : '☆' });
  star.onclick = () => annotate(index, note?.text ?? '', !starred, 'star');
  const write = h('button', { class: 'write plain', text: note?.text ? 'Edit note' : 'Add note' });
  write.onclick = () => edit('Your note · clear to remove', note?.text ?? '', 'note',
    (text) => annotate(index, text, starred, 'write'));
  const source = h('button', { class: 'plain', text: 'Page ' + (pageIndex + 1) });
  source.onclick = () => go(pageIndex, index);
  const version = branch ? ` · Version ${branch.current}/${branch.total}` : '';
  const speaker = role === 'human' ? 'You' : 'Claude';
  return h('article', { id: 'message-' + index, 'data-index': index, 'data-role': role, tabindex: '-1' },
    h('div', { class: 'row' }, h('h3', { text: `${speaker} · ${index + 1}${version}` }),
      h('div', { class: 'tools' }, view !== 'book' && source, view !== 'conversation' && write, view !== 'conversation' && star)),
    text.trim() ? h('div', { class: 'prose', text, dir: 'auto' }) : h('em', { text: 'No readable text was captured.' }),
    view !== 'conversation' && note?.text ? h('aside', { class: 'note', dir: 'auto' }, h('strong', { text: 'Your note' }), note.text) : null);
}

function drawPage(): void {
  const here = pages[page]!;
  const chapter = book.chapters[here.chapter]!;
  const notes = new Map(book.notes.map((n) => [n.index, n]));
  const isBook = view === 'book';
  byId('heading').textContent = isBook ? chapter.title : view === 'study' ? 'Stars and notes' : 'Conversation';
  byId('counter').textContent = isBook ? `Chapter ${here.chapter + 1} of ${book.chapters.length}  /  Page ${page + 1}`
    : view === 'study' ? `${notes.size} marked messages` : `${book.source.messages.length} messages in order`;
  byId('edit-chapter').hidden = byId('pager').hidden = !isBook;
  byId('split').hidden = here.start === chapter.start;
  byId('merge').hidden = here.chapter === 0;
  byId('page-number').textContent = `${page + 1} / ${pages.length}`;
  byId<HTMLButtonElement>('next').disabled = page === pages.length - 1;
  byId<HTMLButtonElement>('prev').disabled = page === 0;
  const content = document.createDocumentFragment();
  for (const [number, { start, end }] of pages.entries()) {
    if (isBook && page !== number) continue;
    for (let i = start; i < end; i++) {
      if (view !== 'study' || notes.has(i)) content.append(message(i, number, notes.get(i)));
    }
  }
  if (!content.childElementCount) content.append(h('p', { text: 'Star a message or add a note in Book view. Your selections will appear here in page order.' }));
  reading.replaceChildren(content);
}

byId('prev').onclick = () => go(page - 1);
byId('next').onclick = () => go(page + 1);
byId('size').onclick = () => byId('size').setAttribute('aria-pressed', String(reading.classList.toggle('large')));
for (const mode of ['book', 'conversation', 'study'] as const) byId(mode + '-view').onclick = () => show(mode);
document.addEventListener('keydown', (event) => {
  if (!book || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || document.querySelector('dialog[open]')) return;
  if ((event.target as HTMLElement).closest('input, textarea, select')) return;
  if (event.key === '/') {
    event.preventDefault();
    query.focus();
  }
  if (view !== 'book') return;
  if (event.key === 'ArrowLeft') go(page - 1);
  if (event.key === 'ArrowRight') go(page + 1);
});
