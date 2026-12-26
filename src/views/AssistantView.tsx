import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  RotateCcw,
  Square,
  Trash2,
} from 'lucide-react';
import type { ChatMessage, ToolCallTrace, UserProfile } from '../../shared/types.ts';
import type {
  ExtendedCart,
  OrderDetailPayload,
  OrderPreviewPayload,
  StarterPrompt,
} from '../services/api.ts';
import {
  HERO_IMAGE,
  formatAllergenLabel,
  formatDietLabel,
  formatInr,
  formatTimeShort,
} from '../lib/format.ts';
import { ToolCallCard } from '../components/ToolCallCard.tsx';
import { CartPanel } from '../components/CartPanel.tsx';

export interface ActiveTurnState {
  text: string;
  toolCalls: ToolCallTrace[];
}

interface AssistantViewProps {
  user: UserProfile | null;
  aiConfigured: boolean;
  messages: ChatMessage[];
  activeTurn: ActiveTurnState | null;
  streaming: boolean;
  streamError: string | null;
  lastFailedPrompt: string | null;
  starterPrompts: StarterPrompt[];
  cart: ExtendedCart | null;
  cartBusy: boolean;
  onSendMessage: (text: string) => void;
  onStopStream: () => void;
  onRetryLast: () => void;
  onClearHistory: () => Promise<void>;
  onUpdateQuantity: (dishId: string, quantity: number) => Promise<void>;
  onRemoveItem: (dishId: string) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewOrder: () => Promise<OrderPreviewPayload>;
  onPlaceOrder: (
    confirmationId: string,
    highValueConfirm: boolean,
  ) => Promise<OrderDetailPayload>;
  onViewOrderInOrders: (orderId: string) => void;
  onBrowseRestaurants: () => void;
  onOpenProfile: () => void;
}

export const AssistantView: React.FC<AssistantViewProps> = ({
  user,
  aiConfigured,
  messages,
  activeTurn,
  streaming,
  streamError,
  lastFailedPrompt,
  starterPrompts,
  cart,
  cartBusy,
  onSendMessage,
  onStopStream,
  onRetryLast,
  onClearHistory,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  onPreviewOrder,
  onPlaceOrder,
  onViewOrderInOrders,
  onBrowseRestaurants,
  onOpenProfile,
}) => {
  const [draft, setDraft] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, activeTurn?.text, activeTurn?.toolCalls.length]);

  const submitDraft = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || streaming) return;
    setDraft('');
    onSendMessage(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitDraft();
    }
  };

  const handleClear = async () => {
    setClearing(true);
    try {
      await onClearHistory();
      setConfirmClear(false);
    } finally {
      setClearing(false);
    }
  };

  const hasConversation = messages.length > 0 || activeTurn !== null;

  return (
    <div className="mx-auto grid h-[calc(100vh-4rem)] max-w-[1440px] grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_390px]">
      {/* Left: Streaming Chat Column */}
      <section className="flex min-h-0 flex-col border-rule bg-canvas lg:border-r">
        {/* Quiet Context Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule bg-canvas px-4 py-2.5 sm:px-6 lg:px-8">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-muted">
            {user ? (
              <>
                <span className="font-medium text-ink">{user.name}</span>
                <span>·</span>
                <span>{user.city}</span>
                <span>·</span>
                <span>{formatDietLabel(user.diet)}</span>
                {user.allergens.length > 0 && (
                  <>
                    <span>·</span>
                    <span>
                      Blocks {user.allergens.map(formatAllergenLabel).join(', ')}
                    </span>
                  </>
                )}
                {user.budget_default !== null && (
                  <>
                    <span>·</span>
                    <span className="font-mono-tabular">
                      Budget {formatInr(user.budget_default)}
                    </span>
                  </>
                )}
              </>
            ) : (
              <span>Loading dining profile…</span>
            )}
            <button
              type="button"
              onClick={onOpenProfile}
              className="ml-1 text-[12px] font-medium text-accent hover:underline"
            >
              Edit
            </button>
          </div>

          {hasConversation && (
            <div className="flex shrink-0 items-center gap-2">
              {confirmClear ? (
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="text-muted">Clear chat?</span>
                  <button
                    type="button"
                    disabled={clearing}
                    onClick={handleClear}
                    className="font-medium text-danger hover:underline disabled:opacity-50"
                  >
                    {clearing ? 'Clearing…' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="text-muted hover:text-ink"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={streaming}
                  onClick={() => setConfirmClear(true)}
                  className="flex items-center gap-1.5 text-[12px] font-medium text-muted transition-colors hover:text-ink disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear chat</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* AI Configuration Notice when key is absent */}
        {!aiConfigured && (
          <div className="border-b border-warn/30 bg-warn/5 px-4 py-2.5 text-[12.5px] text-ink sm:px-6 lg:px-8">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
              <p>
                <span className="font-semibold">Assistant model key not configured.</span>{' '}
                Add <span className="font-mono-tabular">GEMINI_API_KEY</span> to enable live
                conversational ordering. Browse, Cart, Orders, and MCP Connect are fully active.
              </p>
            </div>
          </div>
        )}

        {/* Messages / Empty Editorial State */}
        <div className="editorial-scroll flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8">
          {!hasConversation ? (
            <div className="mx-auto max-w-2xl">
              <div className="overflow-hidden rounded-lg border border-rule bg-surface">
                <div className="relative aspect-[16/7] w-full overflow-hidden bg-surface-subtle">
                  <img
                    src={HERO_IMAGE}
                    alt="Warm spread of Indian curries, dosa, biryani, and naan on a wooden table"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover object-center"
                  />
                </div>
                <div className="p-6 sm:p-7">
                  <h1 className="text-[28px] font-semibold leading-[1.15] tracking-[-0.02em] text-ink sm:text-[32px]">
                    What would you like to eat tonight?
                  </h1>
                  <p className="mt-2.5 max-w-xl text-[14.5px] leading-relaxed text-muted">
                    Ask in plain language with your budget, spice level, or dietary rules. Every
                    action runs through authenticated Twiggy MCP tools with live allergen and order
                    confirmation checks.
                  </p>
                </div>
              </div>

              {starterPrompts.length > 0 && (
                <div className="mt-6">
                  <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">
                    Sample Requests from the Challenge Dataset
                  </h2>
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                    {starterPrompts.slice(0, 6).map((prompt) => (
                      <button
                        key={prompt.id}
                        type="button"
                        disabled={streaming}
                        onClick={() => onSendMessage(prompt.text)}
                        className="group rounded-md border border-rule bg-surface px-4 py-3 text-left transition-colors hover:border-accent/60 hover:bg-accent-soft/30 disabled:opacity-50"
                      >
                        <p className="text-[13.5px] leading-snug text-ink">
                          {prompt.text}
                        </p>
                        <p className="mt-1.5 text-[11.5px] text-muted">
                          {prompt.city} · {formatDietLabel(prompt.diet)}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-6">
              {messages.map((msg) => (
                <article
                  key={msg.id}
                  className={
                    msg.role === 'user'
                      ? 'flex justify-end'
                      : 'flex flex-col items-start gap-2.5'
                  }
                >
                  {msg.role === 'user' ? (
                    <div className="max-w-[85%] rounded-lg border border-rule bg-surface px-4 py-3 text-[14px] leading-relaxed text-ink">
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                      <p className="font-mono-tabular mt-1.5 text-right text-[11px] text-muted">
                        {formatTimeShort(msg.created_at)}
                      </p>
                    </div>
                  ) : (
                    <div className="w-full space-y-2.5">
                      <div className="flex items-baseline gap-2">
                        <span className="font-display text-[15px] font-semibold text-ink">
                          Genie
                        </span>
                        <span className="font-mono-tabular text-[11px] text-muted">
                          {formatTimeShort(msg.created_at)}
                        </span>
                      </div>

                      {msg.tool_calls && msg.tool_calls.length > 0 && (
                        <div className="space-y-1.5">
                          {msg.tool_calls.map((trace) => (
                            <ToolCallCard key={trace.id} trace={trace} />
                          ))}
                        </div>
                      )}

                      {msg.content && (
                        <div className="max-w-[68ch] whitespace-pre-wrap text-[14.5px] leading-[1.68] text-ink">
                          {msg.content}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              ))}

              {/* Active Streaming Assistant Turn */}
              {activeTurn && (
                <article className="w-full space-y-2.5">
                  <div className="flex items-baseline gap-2">
                    <span className="font-display text-[15px] font-semibold text-ink">
                      Genie
                    </span>
                    <span className="text-[11.5px] text-accent">
                      {streaming ? 'Working…' : 'Stopped'}
                    </span>
                  </div>

                  {activeTurn.toolCalls.length > 0 && (
                    <div className="space-y-1.5">
                      {activeTurn.toolCalls.map((trace) => (
                        <ToolCallCard key={trace.id} trace={trace} />
                      ))}
                    </div>
                  )}

                  {activeTurn.text ? (
                    <div className="max-w-[68ch] whitespace-pre-wrap text-[14.5px] leading-[1.68] text-ink">
                      {activeTurn.text}
                      {streaming && (
                        <span
                          aria-hidden="true"
                          className="ml-0.5 inline-block h-[14px] w-[2px] translate-y-[2px] bg-accent"
                        />
                      )}
                    </div>
                  ) : (
                    streaming &&
                    activeTurn.toolCalls.length === 0 && (
                      <p className="text-[13.5px] text-muted">
                        Planning MCP tool calls…
                      </p>
                    )
                  )}
                </article>
              )}

              {/* Stream Error Banner */}
              {streamError && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/35 bg-danger/5 px-4 py-3 text-[13px] text-ink">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                    <span>{streamError}</span>
                  </div>
                  {lastFailedPrompt && (
                    <button
                      type="button"
                      onClick={onRetryLast}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-rule bg-surface px-3 py-1.5 text-[12px] font-medium text-ink hover:border-ink/30"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retry
                    </button>
                  )}
                </div>
              )}

              <div ref={scrollEndRef} />
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="border-t border-rule bg-surface px-4 py-3 sm:px-6 lg:px-8">
          <form onSubmit={submitDraft} className="mx-auto max-w-3xl">
            <div className="flex items-end gap-2 rounded-lg border border-rule bg-canvas px-3 py-2 focus-within:border-accent">
              <textarea
                ref={textareaRef}
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Ask for mild vegetarian biryani under ₹350, preview your order, or track status..."
                className="max-h-32 min-h-[38px] flex-1 resize-none bg-transparent py-1.5 text-[14px] leading-snug text-ink placeholder:text-muted focus:outline-none"
                aria-label="Message Twiggy Genie assistant"
              />
              {streaming ? (
                <button
                  type="button"
                  onClick={onStopStream}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-rule bg-surface px-3 text-[12.5px] font-medium text-ink hover:bg-surface-subtle"
                >
                  <Square className="h-3 w-3 fill-ink" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!draft.trim()}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-accent text-white transition-colors hover:bg-accent-hover disabled:opacity-40"
                  aria-label="Send message"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>
              )}
            </div>
            <p className="mt-1.5 text-center text-[11.5px] text-muted">
              Press Enter to send · Shift+Enter for newline · Orders always require explicit preview and approval
            </p>
          </form>
        </div>
      </section>

      {/* Right: Sticky Desktop Cart Panel */}
      <div className="hidden min-h-0 lg:block">
        <CartPanel
          cart={cart}
          user={user}
          busy={cartBusy}
          onUpdateQuantity={onUpdateQuantity}
          onRemoveItem={onRemoveItem}
          onClearCart={onClearCart}
          onPreviewOrder={onPreviewOrder}
          onPlaceOrder={onPlaceOrder}
          onViewOrderInOrders={onViewOrderInOrders}
          onBrowseRestaurants={onBrowseRestaurants}
        />
      </div>
    </div>
  );
};
