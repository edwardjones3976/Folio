// Messages between the side panel and the content script. The panel opens a
// long-lived port to the content script of one tab; the content script only ever
// posts on an open port, so it never messages a closed panel.
import type { BookSource } from './book.ts';
import type { SearchResult } from './search.ts';
import { isValidConversationId } from './storage.ts';
import type { JumpResult, MessageAnchor, Resolution, Snapshot } from './types.ts';

export const PORT_NAME = 'folio-panel';
export const PING = 'folio:ping';
/**
 * Sent by the panel to every tab after "Erase all Folio data": a content script
 * empties its in-memory index and keeps it empty until the user re-indexes.
 */
export const ERASE_INDEX = 'folio:erase-index';

/**
 * - 'jump': a stored bookmark, resolved by its anchor.
 * - 'go': an outline entry or search result, named by its key in the index
 *   generation (`revision`) the panel showed; followed by live identity. Answered
 *   with a 'jump' reply.
 * - 'anchor-for': the anchor to save for a new bookmark; null unless `revision`
 *   is still the current generation.
 * - 'capture': explicitly copy the loaded text of the conversation and revision
 *   reviewed in the panel. Full messages never travel in snapshot pushes.
 */
export type PanelRequest =
  | { type: 'jump'; requestId: number; anchor: MessageAnchor; highlightTerm?: string }
  | { type: 'go'; requestId: number; key: string; revision: number; headingIndex?: number; highlightTerm?: string }
  | { type: 'search'; requestId: number; query: string }
  | { type: 'capture'; requestId: number; revision: number; conversationId: string }
  | { type: 'anchor-for'; requestId: number; key: string; revision: number; headingIndex?: number }
  | { type: 'resolve'; requestId: number; anchors: MessageAnchor[] }
  | { type: 'reindex'; requestId: number };

export type ContentReply =
  | { type: 'jump'; requestId: number; result: JumpResult }
  /** `revision`: the index generation the result keys belong to. */
  | { type: 'search'; requestId: number; result: SearchResult; coverage: string; revision: number }
  | { type: 'capture'; requestId: number; source: BookSource }
  | { type: 'anchor-for'; requestId: number; anchor: MessageAnchor | null }
  | { type: 'resolve'; requestId: number; results: Resolution[] }
  | { type: 'reindex'; requestId: number }
  | { type: 'error'; requestId: number; message: string };

export type ContentPush = { type: 'snapshot'; snapshot: Snapshot };

export interface PingReply {
  ok: true;
  provider: 'claude.ai';
  url: string;
  state: Snapshot['state'] | 'starting';
}

const REQUEST_TYPES = new Set(['jump', 'go', 'search', 'anchor-for', 'resolve', 'reindex']);

/** Structural check on messages arriving at the content script. */
export function isPanelRequest(value: unknown): value is PanelRequest {
  if (typeof value !== 'object' || value === null) return false;
  const msg = value as Record<string, unknown>;
  if (msg.type === 'capture') {
    return Number.isSafeInteger(msg.requestId) && Number.isSafeInteger(msg.revision) && isValidConversationId(msg.conversationId);
  }
  return typeof msg.type === 'string' && REQUEST_TYPES.has(msg.type) && Number.isInteger(msg.requestId);
}
