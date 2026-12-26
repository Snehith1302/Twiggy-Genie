import type { ChatMessage, ToolCallTrace } from '../../shared/types.ts';
import type { ExtendedCart } from './api.ts';

export interface SseSessionEvent {
  session_id: string;
  user_city: string;
  user_diet: string;
  applied_allergens: string[];
}

export interface SseToolCallEvent {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface SseToolResultEvent {
  id: string;
  name: string;
  status: ToolCallTrace['status'];
  duration_ms: number;
  result: Record<string, unknown>;
}

export interface SseErrorEvent {
  code: string;
  message: string;
}

export interface SseDoneEvent {
  session_id: string;
  status: 'completed' | 'aborted' | 'timeout' | 'error';
}

export interface StreamChatCallbacks {
  onSession?: (payload: SseSessionEvent) => void;
  onToolCall?: (payload: SseToolCallEvent) => void;
  onToolResult?: (payload: SseToolResultEvent) => void;
  onTextDelta?: (delta: string) => void;
  onCartUpdated?: (cart: ExtendedCart) => void;
  onAssistantMessage?: (message: ChatMessage) => void;
  onError?: (payload: SseErrorEvent) => void;
  onDone?: (payload: SseDoneEvent) => void;
}

function dispatchEventBlock(block: string, callbacks: StreamChatCallbacks): void {
  const normalized = block.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of normalized.split('\n')) {
    if (!line || line.startsWith(':')) {
      continue;
    }
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }

  if (dataLines.length === 0) {
    return;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
  } catch {
    return;
  }

  switch (eventName) {
    case 'session':
      callbacks.onSession?.(parsed as unknown as SseSessionEvent);
      break;
    case 'tool_call':
      callbacks.onToolCall?.(parsed as unknown as SseToolCallEvent);
      break;
    case 'tool_result':
      callbacks.onToolResult?.(parsed as unknown as SseToolResultEvent);
      break;
    case 'text_delta':
      if (typeof parsed.delta === 'string') {
        callbacks.onTextDelta?.(parsed.delta);
      }
      break;
    case 'cart_updated':
      if (parsed.cart && typeof parsed.cart === 'object') {
        callbacks.onCartUpdated?.(parsed.cart as ExtendedCart);
      }
      break;
    case 'assistant_message':
      callbacks.onAssistantMessage?.(parsed as unknown as ChatMessage);
      break;
    case 'error':
      callbacks.onError?.(parsed as unknown as SseErrorEvent);
      break;
    case 'done':
      callbacks.onDone?.(parsed as unknown as SseDoneEvent);
      break;
  }
}

/**
 * Streams a chat turn over POST /api/chat/stream using fetch + Bearer auth.
 * Properly buffers partial network chunks across arbitrary TCP boundaries.
 */
export async function streamChatTurn(
  params: {
    token: string;
    message: string;
    sessionId?: string;
    confirmOrder?: boolean;
    highValueConfirm?: boolean;
    signal?: AbortSignal;
  },
  callbacks: StreamChatCallbacks,
): Promise<void> {
  const response = await fetch('/api/chat/stream', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.token}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify({
      message: params.message,
      ...(params.sessionId ? { session_id: params.sessionId } : {}),
      ...(params.confirmOrder !== undefined ? { confirm_order: params.confirmOrder } : {}),
      ...(params.highValueConfirm !== undefined
        ? { high_value_confirm: params.highValueConfirm }
        : {}),
    }),
    signal: params.signal,
  });

  if (!response.ok) {
    const raw = await response.text();
    let code = 'REQUEST_FAILED';
    let message = `Unable to reach assistant (${response.status}).`;
    try {
      const json = JSON.parse(raw) as { error?: { code?: string; message?: string } };
      if (json.error?.code) code = json.error.code;
      if (json.error?.message) message = json.error.message;
    } catch {
      // Fallback to default message
    }
    callbacks.onError?.({ code, message });
    callbacks.onDone?.({ session_id: params.sessionId ?? '', status: 'error' });
    return;
  }

  if (!response.body) {
    callbacks.onError?.({
      code: 'STREAM_UNSUPPORTED',
      message: 'Streaming response body is not available in this browser.',
    });
    callbacks.onDone?.({ session_id: params.sessionId ?? '', status: 'error' });
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      buffer = buffer.replace(/\r\n/g, '\n');

      let delimiterIdx = buffer.indexOf('\n\n');
      while (delimiterIdx !== -1) {
        const block = buffer.slice(0, delimiterIdx);
        buffer = buffer.slice(delimiterIdx + 2);
        dispatchEventBlock(block, callbacks);
        delimiterIdx = buffer.indexOf('\n\n');
      }
    }

    buffer += decoder.decode();
    if (buffer.trim().length > 0) {
      dispatchEventBlock(buffer, callbacks);
    }
  } finally {
    reader.releaseLock();
  }
}
