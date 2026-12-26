import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import type { ChatMessage, ToolCallTrace } from '../../shared/types.ts';
import { AppError } from '../lib/errors.ts';

export const MAX_STORED_MESSAGES = 40;
export const MAX_CONTEXT_MESSAGES = 12;

interface ChatSessionRow {
  id: string;
  user_id: string;
  previous_interaction_id: string | null;
  messages_json: string;
  updated_at: string;
}

export interface ChatSessionRecord {
  id: string;
  user_id: string;
  previous_interaction_id: string | null;
  messages: ChatMessage[];
  updated_at: string;
}

const TOKEN_SCRUB_REGEX = /twg_[A-Za-z0-9_-]{8,}/g;

export function scrubSensitiveText(text: string): string {
  return text.replace(TOKEN_SCRUB_REGEX, '[REDACTED_TOKEN]');
}

function scrubValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return scrubSensitiveText(value);
  }
  if (Array.isArray(value)) {
    return value.map(scrubValue);
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/^(api[_-]?key|authorization|token|secret|password|token_hash)$/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = scrubValue(v);
      }
    }
    return out;
  }
  return value;
}

function mapRow(row: ChatSessionRow): ChatSessionRecord {
  let messages: ChatMessage[] = [];
  try {
    const parsed = JSON.parse(row.messages_json);
    if (Array.isArray(parsed)) {
      messages = parsed as ChatMessage[];
    }
  } catch {
    messages = [];
  }
  return {
    id: row.id,
    user_id: row.user_id,
    previous_interaction_id: row.previous_interaction_id,
    messages,
    updated_at: row.updated_at,
  };
}

export function getOrCreateChatSession(
  db: Database.Database,
  userId: string,
  requestedSessionId?: string,
): ChatSessionRecord {
  if (requestedSessionId) {
    const row = db
      .prepare(
        `SELECT id, user_id, previous_interaction_id, messages_json, updated_at
         FROM chat_sessions
         WHERE id = ? AND user_id = ?`,
      )
      .get(requestedSessionId, userId) as ChatSessionRow | undefined;

    // Strict per-user isolation: never expose or reuse another user's session ID.
    if (!row) {
      throw new AppError(404, 'NOT_FOUND', `Chat session '${requestedSessionId}' was not found.`);
    }
    return mapRow(row);
  }

  const latest = db
    .prepare(
      `SELECT id, user_id, previous_interaction_id, messages_json, updated_at
       FROM chat_sessions
       WHERE user_id = ?
       ORDER BY updated_at DESC
       LIMIT 1`,
    )
    .get(userId) as ChatSessionRow | undefined;

  if (latest) {
    return mapRow(latest);
  }

  const sessionId = `chat_${crypto.randomBytes(10).toString('base64url')}`;
  db.prepare(
    `INSERT INTO chat_sessions (id, user_id, previous_interaction_id, messages_json)
     VALUES (?, ?, NULL, '[]')`,
  ).run(sessionId, userId);

  return getOrCreateChatSession(db, userId, sessionId);
}

export function appendChatTurn(
  db: Database.Database,
  userId: string,
  sessionId: string,
  params: {
    userMessage: string;
    assistantContent: string;
    toolCalls: ToolCallTrace[];
    previousInteractionId: string | null;
  },
): { assistantMessage: ChatMessage; session: ChatSessionRecord } {
  const session = getOrCreateChatSession(db, userId, sessionId);
  const now = new Date().toISOString();

  const userMsg: ChatMessage = {
    id: `msg_${crypto.randomBytes(8).toString('base64url')}`,
    role: 'user',
    content: scrubSensitiveText(params.userMessage),
    created_at: now,
  };

  const sanitizedToolCalls: ToolCallTrace[] = params.toolCalls.map((tc) => ({
    id: tc.id,
    name: tc.name,
    arguments: (scrubValue(tc.arguments) as Record<string, unknown>) ?? {},
    result: tc.result !== undefined ? scrubValue(tc.result) : undefined,
    duration_ms: tc.duration_ms,
    status: tc.status,
  }));

  const assistantMsg: ChatMessage = {
    id: `msg_${crypto.randomBytes(8).toString('base64url')}`,
    role: 'assistant',
    content: scrubSensitiveText(params.assistantContent),
    ...(sanitizedToolCalls.length > 0 ? { tool_calls: sanitizedToolCalls } : {}),
    created_at: new Date().toISOString(),
  };

  const boundedMessages = [...session.messages, userMsg, assistantMsg].slice(-MAX_STORED_MESSAGES);

  db.prepare(
    `UPDATE chat_sessions
     SET messages_json = ?,
         previous_interaction_id = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ? AND user_id = ?`,
  ).run(JSON.stringify(boundedMessages), params.previousInteractionId, sessionId, userId);

  return {
    assistantMessage: assistantMsg,
    session: getOrCreateChatSession(db, userId, sessionId),
  };
}

export function clearChatHistory(
  db: Database.Database,
  userId: string,
  requestedSessionId?: string,
): { cleared: true } {
  if (requestedSessionId) {
    const res = db
      .prepare('DELETE FROM chat_sessions WHERE id = ? AND user_id = ?')
      .run(requestedSessionId, userId);
    if (res.changes === 0) {
      throw new AppError(404, 'NOT_FOUND', `Chat session '${requestedSessionId}' was not found.`);
    }
    return { cleared: true };
  }

  db.prepare('DELETE FROM chat_sessions WHERE user_id = ?').run(userId);
  return { cleared: true };
}

export function hasRecentPreviewInHistory(
  messages: readonly ChatMessage[],
): { hasPreview: boolean; confirmationId?: string; requiresHighValue?: boolean; total?: number } {
  // Inspect most recent messages first so multi-turn confirmations match the latest preview.
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const calls = messages[i].tool_calls ?? [];
    for (let j = calls.length - 1; j >= 0; j -= 1) {
      const call = calls[j];
      if (call.name === 'place_order' && call.status === 'ok') {
        // Already placed after the previous preview.
        return { hasPreview: false };
      }
      if (
        call.name === 'preview_order' &&
        call.status === 'ok' &&
        call.result &&
        typeof call.result === 'object'
      ) {
        const preview = (call.result as { preview?: Record<string, any> }).preview;
        if (preview && typeof preview.confirmation_id === 'string') {
          return {
            hasPreview: true,
            confirmationId: preview.confirmation_id,
            requiresHighValue: Boolean(preview.requires_high_value_confirm),
            total: typeof preview.total === 'number' ? preview.total : undefined,
          };
        }
      }
    }
  }
  return { hasPreview: false };
}

export function buildCompactTranscriptInput(
  messages: readonly ChatMessage[],
  latestUserMessage: string,
): string {
  const recent = messages.slice(-MAX_CONTEXT_MESSAGES);
  if (recent.length === 0) {
    return latestUserMessage;
  }
  const lines = recent.map((m) => {
    const roleLabel = m.role === 'user' ? 'User' : 'Assistant';
    const toolNote =
      m.tool_calls && m.tool_calls.length > 0
        ? ` [tools: ${m.tool_calls.map((t) => `${t.name}:${t.status}`).join(', ')}]`
        : '';
    return `${roleLabel}${toolNote}: ${m.content.slice(0, 500)}`;
  });
  return `Recent conversation context:\n${lines.join('\n')}\n\nLatest user message:\n${latestUserMessage}`;
}
