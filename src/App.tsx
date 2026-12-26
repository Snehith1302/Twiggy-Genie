import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type {
  Allergen,
  ChatMessage,
  DietType,
  PublicUserProfile,
  ToolCallTrace,
  UserProfile,
} from '../shared/types.ts';
import {
  api,
  type ExtendedCart,
  type OrderDetailPayload,
  type OrderListItem,
  type OrderPreviewPayload,
  type RuntimeConfig,
  type StarterPrompt,
} from './services/api.ts';
import { streamChatTurn } from './services/sse.ts';
import { TopNav, type AppView } from './components/TopNav.tsx';
import { ProfileModal } from './components/ProfileModal.tsx';
import { CartPanel } from './components/CartPanel.tsx';
import { RestaurantMenuDrawer } from './components/RestaurantMenuDrawer.tsx';
import { AssistantView, type ActiveTurnState } from './views/AssistantView.tsx';
import { BrowseView } from './views/BrowseView.tsx';
import { OrdersView } from './views/OrdersView.tsx';
import { McpConnectView } from './views/McpConnectView.tsx';

const ACTIVE_PROFILE_KEY = 'twiggy_active_profile_id';
const DEFAULT_PROFILE_ID = 'user_ananya_blr';

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('assistant');
  const [config, setConfig] = useState<RuntimeConfig | null>(null);
  const [profiles, setProfiles] = useState<PublicUserProfile[]>([]);
  const [starterPrompts, setStarterPrompts] = useState<StarterPrompt[]>([]);

  // Security: Bearer token lives strictly in React memory (never persisted in localStorage)
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const [cart, setCart] = useState<ExtendedCart | null>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatSessionId, setChatSessionId] = useState<string | undefined>(undefined);
  const [activeTurn, setActiveTurn] = useState<ActiveTurnState | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [switchingProfileId, setSwitchingProfileId] = useState<string | null>(null);
  const [mobileCartOpen, setMobileCartOpen] = useState(false);
  const [menuRestaurantId, setMenuRestaurantId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'error' } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    setToast({ text, tone });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  const hydrateUserData = useCallback(async (sessionToken: string) => {
    const [cartRes, ordersRes, historyRes] = await Promise.all([
      api.getCart(sessionToken),
      api.listOrders(sessionToken),
      api.getChatHistory(sessionToken),
    ]);
    setCart(cartRes.cart);
    setOrders(ordersRes.orders);
    setSelectedOrderId(ordersRes.orders[0]?.id ?? null);
    setChatSessionId(historyRes.session.id);
    setMessages(historyRes.session.messages);
  }, []);

  const startSessionForProfile = useCallback(
    async (profileId: string) => {
      abortRef.current?.abort();
      abortRef.current = null;
      setStreaming(false);
      setActiveTurn(null);
      setStreamError(null);
      setLastFailedPrompt(null);

      const session = await api.createDemoSession(profileId, 'Genie Web Session');
      setToken(session.token);
      setUser(session.user);
      try {
        window.localStorage.setItem(ACTIVE_PROFILE_KEY, session.user.id);
      } catch {
        // Ignore storage errors in private mode
      }
      await hydrateUserData(session.token);
    },
    [hydrateUserData],
  );

  // Initial bootstrap
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      setBootstrapping(true);
      setBootError(null);
      try {
        const [cfg, profs, prompts] = await Promise.all([
          api.getConfig(),
          api.listProfiles(),
          api.getStarterPrompts(),
        ]);
        if (cancelled) return;

        setConfig(cfg);
        setProfiles(profs.profiles);
        setStarterPrompts(prompts.prompts);

        let savedId = DEFAULT_PROFILE_ID;
        try {
          const stored = window.localStorage.getItem(ACTIVE_PROFILE_KEY);
          if (stored && profs.profiles.some((p) => p.id === stored)) {
            savedId = stored;
          } else if (profs.profiles.length > 0 && !profs.profiles.some((p) => p.id === savedId)) {
            savedId = profs.profiles[0].id;
          }
        } catch {
          // Ignore storage error
        }

        await startSessionForProfile(savedId);
      } catch (err) {
        if (!cancelled) {
          setBootError(
            err instanceof Error
              ? err.message
              : 'Unable to initialize Twiggy Genie session.',
          );
        }
      } finally {
        if (!cancelled) {
          setBootstrapping(false);
        }
      }
    }

    void boot();

    return () => {
      cancelled = true;
      abortRef.current?.abort();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [startSessionForProfile]);

  // Escape closes mobile cart drawer
  useEffect(() => {
    if (!mobileCartOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileCartOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileCartOpen]);

  const handleSwitchProfile = async (profileId: string) => {
    if (profileId === user?.id) {
      setProfileModalOpen(false);
      return;
    }
    setSwitchingProfileId(profileId);
    try {
      await startSessionForProfile(profileId);
      setProfileModalOpen(false);
      setMenuRestaurantId(null);
      showToast('Switched dining profile and minted fresh session token.');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Unable to switch profile.',
        'error',
      );
    } finally {
      setSwitchingProfileId(null);
    }
  };

  const handleUpdateProfile = async (patch: {
    address?: string;
    diet?: DietType;
    allergens?: Allergen[];
    budget_default?: number | null;
    spice_max?: number;
  }) => {
    if (!token) return;
    const res = await api.updateMe(token, patch);
    setUser(res.user);
    const cartRes = await api.getCart(token);
    setCart(cartRes.cart);
    showToast('Profile safety rules updated.');
  };

  const refreshOrders = useCallback(async () => {
    if (!token) return;
    const res = await api.listOrders(token);
    setOrders(res.orders);
  }, [token]);

  const handleAddDish = async (
    dishId: string,
    quantity: number,
    replaceCart = false,
  ) => {
    if (!token) return;
    setCartBusy(true);
    try {
      const res = await api.addCartItem(token, {
        dish_id: dishId,
        quantity,
        replace_cart: replaceCart,
      });
      setCart(res.cart);
      showToast('Added to cart.');
    } finally {
      setCartBusy(false);
    }
  };

  const handleUpdateQuantity = async (dishId: string, quantity: number) => {
    if (!token) return;
    setCartBusy(true);
    try {
      const res = await api.updateCartItem(token, dishId, quantity);
      setCart(res.cart);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update item.', 'error');
    } finally {
      setCartBusy(false);
    }
  };

  const handleRemoveItem = async (dishId: string) => {
    if (!token) return;
    setCartBusy(true);
    try {
      const res = await api.removeCartItem(token, dishId);
      setCart(res.cart);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not remove item.', 'error');
    } finally {
      setCartBusy(false);
    }
  };

  const handleClearCart = async () => {
    if (!token) return;
    setCartBusy(true);
    try {
      const res = await api.clearCart(token);
      setCart(res.cart);
      showToast('Cart cleared.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not clear cart.', 'error');
    } finally {
      setCartBusy(false);
    }
  };

  const handlePreviewOrder = async (): Promise<OrderPreviewPayload> => {
    if (!token) {
      throw new Error('Session not ready.');
    }
    const res = await api.previewOrder(token);
    return res.preview;
  };

  const handlePlaceOrder = async (
    confirmationId: string,
    highValueConfirm: boolean,
  ): Promise<OrderDetailPayload> => {
    if (!token) {
      throw new Error('Session not ready.');
    }
    const detail = await api.placeOrder(token, confirmationId, highValueConfirm);
    const [cartRes, ordersRes] = await Promise.all([
      api.getCart(token),
      api.listOrders(token),
    ]);
    setCart(cartRes.cart);
    setOrders(ordersRes.orders);
    setSelectedOrderId(detail.order.id);
    showToast(`Order ${detail.order.id} placed.`);
    return detail;
  };

  const handleViewOrderInOrders = (orderId: string) => {
    setSelectedOrderId(orderId);
    setMobileCartOpen(false);
    setActiveView('orders');
  };

  const handleSendMessage = useCallback(
    (text: string) => {
      if (!token || streaming) return;

      const userMsg: ChatMessage = {
        id: `local_u_${Date.now()}`,
        role: 'user',
        content: text,
        created_at: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, userMsg]);
      setActiveTurn({ text: '', toolCalls: [] });
      setStreamError(null);
      setLastFailedPrompt(null);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      let committedFinalMessage = false;
      let shouldRefreshOrders = false;
      let localText = '';
      let localTools: ToolCallTrace[] = [];

      void streamChatTurn(
        {
          token,
          message: text,
          sessionId: chatSessionId,
          signal: controller.signal,
        },
        {
          onSession: (evt) => {
            if (evt.session_id) {
              setChatSessionId(evt.session_id);
            }
          },
          onToolCall: (evt) => {
            const trace: ToolCallTrace = {
              id: evt.id,
              name: evt.name,
              arguments: evt.arguments,
              status: 'pending',
            };
            localTools = [...localTools, trace];
            setActiveTurn({ text: localText, toolCalls: localTools });
          },
          onToolResult: (evt) => {
            if (
              (evt.name === 'place_order' || evt.name === 'cancel_order') &&
              evt.status === 'ok'
            ) {
              shouldRefreshOrders = true;
            }
            const idx = localTools.findIndex((t) => t.id === evt.id);
            if (idx >= 0) {
              localTools = localTools.map((t) =>
                t.id === evt.id
                  ? {
                      ...t,
                      status: evt.status,
                      duration_ms: evt.duration_ms,
                      result: evt.result,
                    }
                  : t,
              );
            } else {
              localTools = [
                ...localTools,
                {
                  id: evt.id,
                  name: evt.name,
                  arguments: {},
                  status: evt.status,
                  duration_ms: evt.duration_ms,
                  result: evt.result,
                },
              ];
            }
            setActiveTurn({ text: localText, toolCalls: localTools });
          },
          onTextDelta: (delta) => {
            localText += delta;
            setActiveTurn({ text: localText, toolCalls: localTools });
          },
          onCartUpdated: (nextCart) => {
            setCart(nextCart);
          },
          onAssistantMessage: (assistantMsg) => {
            committedFinalMessage = true;
            setMessages((prev) => [...prev, assistantMsg]);
            setActiveTurn(null);
          },
          onError: (err) => {
            setStreamError(err.message);
            setLastFailedPrompt(text);
          },
          onDone: () => {
            if (!committedFinalMessage && (localText || localTools.length > 0)) {
              setMessages((prev) => [
                ...prev,
                {
                  id: `local_a_${Date.now()}`,
                  role: 'assistant',
                  content: localText,
                  tool_calls: localTools.length > 0 ? localTools : undefined,
                  created_at: new Date().toISOString(),
                },
              ]);
              setActiveTurn(null);
            }
            if (shouldRefreshOrders) {
              void refreshOrders();
            }
          },
        },
      )
        .catch((err) => {
          if (err instanceof DOMException && err.name === 'AbortError') {
            if (localText || localTools.length > 0) {
              setMessages((prev) => [
                ...prev,
                {
                  id: `local_a_abort_${Date.now()}`,
                  role: 'assistant',
                  content: localText,
                  tool_calls: localTools.length > 0 ? localTools : undefined,
                  created_at: new Date().toISOString(),
                },
              ]);
            }
            setActiveTurn(null);
            return;
          }
          setStreamError(
            err instanceof Error ? err.message : 'Streaming connection interrupted.',
          );
          setLastFailedPrompt(text);
          setActiveTurn(null);
        })
        .finally(() => {
          setStreaming(false);
          if (abortRef.current === controller) {
            abortRef.current = null;
          }
        });
    },
    [token, streaming, chatSessionId, refreshOrders],
  );

  const handleStopStream = () => {
    abortRef.current?.abort();
  };

  const handleRetryLast = () => {
    if (!lastFailedPrompt) return;
    const prompt = lastFailedPrompt;
    setStreamError(null);
    setLastFailedPrompt(null);
    handleSendMessage(prompt);
  };

  const handleClearHistory = async () => {
    if (!token) return;
    await api.clearChatHistory(token, chatSessionId);
    setMessages([]);
    setActiveTurn(null);
    setStreamError(null);
    setLastFailedPrompt(null);
    showToast('Chat history cleared.');
  };

  const cartCount = cart?.items.reduce((acc, i) => acc + i.quantity, 0) ?? 0;

  if (bootstrapping) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-canvas text-ink">
        <span className="font-display text-3xl font-semibold tracking-[-0.02em]">
          Twiggy <span className="text-accent">Genie</span>
        </span>
        <div className="mt-4 flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin text-accent" />
          <span>Starting authenticated session…</span>
        </div>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <div className="max-w-md rounded-lg border border-rule bg-surface p-6 text-center">
          <h1 className="font-display text-2xl font-semibold text-ink">
            Unable to connect
          </h1>
          <p className="mt-2 text-sm text-muted">{bootError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <TopNav
        activeView={activeView}
        onSelectView={setActiveView}
        user={user}
        cartCount={cartCount}
        cartTotal={cart?.total ?? 0}
        onOpenProfile={() => setProfileModalOpen(true)}
        onOpenMobileCart={() => setMobileCartOpen(true)}
      />

      {activeView === 'assistant' && (
        <AssistantView
          user={user}
          aiConfigured={config?.ai_configured ?? true}
          messages={messages}
          activeTurn={activeTurn}
          streaming={streaming}
          streamError={streamError}
          lastFailedPrompt={lastFailedPrompt}
          starterPrompts={starterPrompts}
          cart={cart}
          cartBusy={cartBusy}
          onSendMessage={handleSendMessage}
          onStopStream={handleStopStream}
          onRetryLast={handleRetryLast}
          onClearHistory={handleClearHistory}
          onUpdateQuantity={handleUpdateQuantity}
          onRemoveItem={handleRemoveItem}
          onClearCart={handleClearCart}
          onPreviewOrder={handlePreviewOrder}
          onPlaceOrder={handlePlaceOrder}
          onViewOrderInOrders={handleViewOrderInOrders}
          onBrowseRestaurants={() => setActiveView('browse')}
          onOpenProfile={() => setProfileModalOpen(true)}
        />
      )}

      {activeView === 'browse' && (
        <BrowseView
          token={token}
          user={user}
          onSelectRestaurant={(id) => setMenuRestaurantId(id)}
        />
      )}

      {activeView === 'orders' && (
        <OrdersView
          token={token}
          orders={orders}
          selectedOrderId={selectedOrderId}
          onSelectOrder={setSelectedOrderId}
          onRefreshOrders={refreshOrders}
          onBrowseRestaurants={() => setActiveView('browse')}
        />
      )}

      {activeView === 'mcp' && (
        <McpConnectView token={token} user={user} config={config} />
      )}

      {/* Profile Modal */}
      <ProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        profiles={profiles}
        activeUser={user}
        switchingProfileId={switchingProfileId}
        onSwitchProfile={handleSwitchProfile}
        onUpdateProfile={handleUpdateProfile}
      />

      {/* Restaurant Menu Drawer */}
      <RestaurantMenuDrawer
        restaurantId={menuRestaurantId}
        token={token}
        onClose={() => setMenuRestaurantId(null)}
        onAddDish={handleAddDish}
      />

      {/* Mobile / Cross-View Cart Slide-Over Drawer */}
      {mobileCartOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-ink/40 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Shopping cart drawer"
          onClick={() => setMobileCartOpen(false)}
        >
          <div
            className="h-full w-full max-w-md border-l border-rule bg-surface shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <CartPanel
              cart={cart}
              user={user}
              busy={cartBusy}
              onUpdateQuantity={handleUpdateQuantity}
              onRemoveItem={handleRemoveItem}
              onClearCart={handleClearCart}
              onPreviewOrder={handlePreviewOrder}
              onPlaceOrder={handlePlaceOrder}
              onViewOrderInOrders={handleViewOrderInOrders}
              onBrowseRestaurants={() => {
                setMobileCartOpen(false);
                setActiveView('browse');
              }}
              onCloseMobile={() => setMobileCartOpen(false)}
            />
          </div>
        </div>
      )}

      {/* Quiet Toast Feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed right-5 bottom-5 z-50 flex items-center gap-3 rounded-md border px-4 py-2.5 text-[13px] font-medium shadow-lg ${
            toast.tone === 'error'
              ? 'border-danger/40 bg-surface text-danger'
              : 'border-rule bg-ink text-white'
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="opacity-70 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
