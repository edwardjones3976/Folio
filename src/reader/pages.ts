import { parseQuery } from '../shared/search.ts';
import type { Book } from '../shared/book.ts';

export interface BookPage {
  start: number;
  end: number;
  chapter: number;
}

/** Every message belongs to exactly one page even if the first prompt is missing. */
export function paginate(book: Book): BookPage[] {
  const pages: BookPage[] = [];
  let chapter = 0;
  const messages = book.source.messages;
  for (const [start, message] of messages.entries()) {
    if (start && message.role !== 'human') continue;
    if (start === book.chapters[chapter + 1]?.start) chapter++;
    if (pages.length) pages.at(-1)!.end = start;
    pages.push({ start, end: messages.length, chapter });
  }
  return pages;
}

export interface Match {
  index: number;
  page: number;
  excerpt: string;
  note: boolean;
}

// Keep one result per message. A repeated character in a large book should
// never allocate a range for every occurrence.
export function findMessages(book: Book, pages: BookPage[], query: string, speaker: string): Match[] {
  const terms = parseQuery(query).map((t) => t.toLowerCase());
  const notes = new Map(book.notes.map((n) => [n.index, n.text]));
  const matches: Match[] = [];
  for (const [page, { start, end }] of pages.entries()) {
    for (let index = start; index < end; index++) {
      const message = book.source.messages[index]!;
      if (speaker && speaker !== message.role) continue;
      for (const note of [false, true]) {
        const text = (note ? notes.get(index) : message.text)?.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const folded = text.toLowerCase();
        if (!terms.every((term) => folded.includes(term))) continue;
        const from = Math.max(0, folded.indexOf(terms[0] ?? '') - 24);
        const excerpt = (from ? '…' : '') + text.slice(from, from + 88) + (from + 88 < text.length ? '…' : '');
        matches.push({ index, page, excerpt, note });
        break;
      }
    }
  }
  return matches;
}
