import { createBook } from '../shared/book.ts';
import type { Book } from '../shared/book.ts';

/** An authored example, available without connecting to Claude. */
export async function sampleBook(): Promise<Book> {
  const pages = [
    ['How do I find the first 7 in a sorted array if it appears several times?',
      'Look for the first place a 7 could go.\n\nIn [2, 4, 7, 7, 7, 9], that place is index 2. A search that stops at the first equal value it sees might return index 3 instead.\n\nKeep a window of candidates. Each time you land on a 7, keep that index as a possible answer and keep looking to its left.'],
    ['What stays true as the window shrinks?',
      'Every value before left is smaller than the target. Every value at or beyond right is at least as large. The unknown indices lie between them, including left and excluding right.'],
    ['Show me the loop in Python.',
      'def first_index(values, target):\n    left, right = 0, len(values)\n    while left < right:\n        mid = (left + right) // 2\n        if values[mid] < target:\n            left = mid + 1\n        else:\n            right = mid\n    if left < len(values) and values[left] == target:\n        return left\n    return -1'],
    ['What happens if there is no 7?',
      'For [2, 4, 9], the two bounds meet at index 2. The value there is 9, so the equality check fails and the function returns −1. The insertion point is useful even when the value is absent.'],
    ['Which tests would catch the easy mistakes?',
      'Try an empty list, a single match, all values equal, and targets outside either end. For a repeated value, check the exact index. Checking only the value at that index can hide a bug.'],
  ];
  const book = await createBook({
    conversationId: 'folio-example', title: 'A field guide to binary search',
    capturedAt: '2026-12-17T00:00:00.000Z', omitted: 0,
    warnings: ['Synthetic example written for Folio. No live chat was used.'],
    messages: pages.flatMap(([question, answer]) => [
      { role: 'human' as const, text: question!, branch: null },
      { role: 'assistant' as const, text: answer!, branch: null },
    ]),
  });
  book.chapters = [
    { start: 0, title: 'The first match' },
    { start: 4, title: 'Writing the loop' },
    { start: 6, title: 'Missing values' },
    { start: 8, title: 'Testing the boundaries' },
  ];
  book.notes = [{ index: 3, text: 'Trace the bounds by hand before writing the loop.', starred: true }];
  return book;
}
