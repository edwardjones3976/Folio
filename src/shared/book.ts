// A portable book is a single capture plus editable references into its chronology.
// All indices are zero-based. The checksum detects damage, not authorship.
import { isValidConversationId, NOTE_MAX, TITLE_MAX } from './storage.ts';
import { excerpt } from './text.ts';
import type { BranchInfo, Role } from './types.ts';

export const MAX_BOOK_BYTES = 8 * 1024 * 1024;
const TOO_LARGE = 'This book exceeds the 8 MiB file limit.';

export interface BookSource {
  conversationId: string;
  title: string;
  capturedAt: string;
  omitted: number;
  warnings: string[];
  messages: { role: Role; text: string; branch: BranchInfo | null }[];
}

export interface Book {
  format: 'folio-book';
  version: 1;
  readonly source: BookSource;
  readonly digest: string;
  chapters: { start: number; title: string }[];
  notes: { index: number; text: string; starred: boolean }[];
}

function check(ok: unknown, reason = 'Invalid Folio book data.'): asserts ok {
  if (!ok) throw new Error(reason);
}

function fields(raw: unknown, keys: string[]): asserts raw is Record<string, unknown> {
  check(raw && typeof raw === 'object' && !Array.isArray(raw));
  check(Object.keys(raw).length === keys.length && keys.every((key) => Object.hasOwn(raw, key)));
}

function label(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && value.trim().length > 0;
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

export function checkSize(json: string): void {
  check(json.length <= MAX_BOOK_BYTES && new TextEncoder().encode(json).length <= MAX_BOOK_BYTES, TOO_LARGE);
}

// Rebuild in fixed field order so JSON key order does not affect the checksum.
// Detach and freeze the entire source before any asynchronous work.
function readSource(raw: unknown): BookSource {
  fields(raw, ['conversationId', 'title', 'capturedAt', 'omitted', 'warnings', 'messages']);
  const { conversationId, title, capturedAt, omitted, warnings, messages } = raw;
  check(isValidConversationId(conversationId) && label(title, 1000), 'Invalid conversation ID or title.');
  check(typeof capturedAt === 'string' && capturedAt.length === 24 && Number.isFinite(Date.parse(capturedAt))
    && new Date(capturedAt).toISOString() === capturedAt, 'Invalid capture time.');
  check(integer(omitted, 0, Number.MAX_SAFE_INTEGER));
  check(Array.isArray(warnings) && warnings.length <= 32 && warnings.every((w) => label(w, 1000)));
  check(Array.isArray(messages) && messages.length > 0 && messages.length <= 5000,
    'A book needs between 1 and 5,000 messages.');
  // Reject clearly oversized captures before building any JSON strings.
  let remaining = MAX_BOOK_BYTES;
  const copies = Array.from(messages, (message: unknown): BookSource['messages'][number] => {
    fields(message, ['role', 'text', 'branch']);
    const { role, text, branch } = message;
    check(role === 'human' || role === 'assistant');
    check(typeof text === 'string');
    remaining -= text.length;
    check(remaining >= 0, TOO_LARGE);
    if (branch === null) return Object.freeze({ role, text, branch });
    fields(branch, ['current', 'total']);
    const { current, total } = branch;
    check(integer(total, 2, 999) && integer(current, 1, total));
    return Object.freeze({ role, text, branch: Object.freeze({ current, total }) });
  });
  check(copies.some((m) => m.text.trim()), 'No readable messages were captured.');
  const source = { conversationId, title, capturedAt, omitted, warnings: [...warnings], messages: copies };
  Object.freeze(source.messages);
  Object.freeze(source.warnings);
  return Object.freeze(source);
}

async function checksum(source: BookSource): Promise<string> {
  const data = new TextEncoder().encode(JSON.stringify(source));
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
}

export async function createBook(input: BookSource): Promise<Book> {
  const source = readSource(input);
  const chapters: Book['chapters'] = [];
  for (const [start, message] of source.messages.entries()) {
    if (start !== 0 && message.role !== 'human') continue;
    // Bound the title excerpt even for very long single-line messages.
    const title = excerpt(message.text.trimStart().slice(0, 200)) || 'Exchange ' + (chapters.length + 1);
    chapters.push({ start, title });
  }
  const book: Book = { format: 'folio-book', version: 1, source, digest: await checksum(source), chapters, notes: [] };
  checkSize(JSON.stringify(book));
  return book;
}

async function readBook(raw: unknown): Promise<Book> {
  fields(raw, ['format', 'version', 'source', 'digest', 'chapters', 'notes']);
  const { format, version, digest, chapters, notes } = raw;
  check(format === 'folio-book' && version === 1, 'Unsupported Folio book format or version.');
  check(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest), 'Invalid source checksum.');
  const source = readSource(raw.source);
  const count = source.messages.length;
  check(Array.isArray(chapters) && chapters.length > 0 && chapters.length <= count);
  let previous = -1;
  for (const chapter of chapters) {
    fields(chapter, ['start', 'title']);
    const { start, title } = chapter;
    check(integer(start, previous + 1, count - 1) && label(title, TITLE_MAX));
    check(previous < 0 ? start === 0 : source.messages[start]!.role === 'human',
      'Chapters must begin at an exchange boundary, starting with the first message.');
    previous = start;
  }
  check(Array.isArray(notes) && notes.length <= count);
  const seen = new Set<number>();
  for (const note of notes) {
    fields(note, ['index', 'text', 'starred']);
    const { index, text, starred } = note;
    check(integer(index, 0, count - 1) && !seen.has(index));
    check(typeof text === 'string' && text.length <= NOTE_MAX && typeof starred === 'boolean');
    seen.add(index);
  }
  check(digest === await checksum(source), 'Source checksum mismatch. The original text or capture details changed.');
  return { format, version, source, digest, chapters, notes };
}

export async function parseBook(json: string): Promise<Book> {
  checkSize(json);
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  return readBook(raw);
}

/** Validate the exact bytes to be downloaded, including any edits to notes or chapters. */
export async function serializeBook(book: Book): Promise<string> {
  const json = JSON.stringify(book);
  await parseBook(json);
  return json;
}
