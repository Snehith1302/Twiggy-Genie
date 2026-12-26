import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type { UserProfile } from '../../shared/types.ts';
import type {
  ExtendedCart,
  OrderDetailPayload,
  OrderPreviewPayload,
} from '../services/api.ts';
import {
  formatAllergenLabel,
  formatDietLabel,
  formatInr,
  formatTimeShort,
} from '../lib/format.ts';

interface CartPanelProps {
  cart: ExtendedCart | null;
  user: UserProfile | null;
  busy: boolean;
  onUpdateQuantity: (dishId: string, quantity: number) => Promise<void>;
  onRemoveItem: (dishId: string) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewOrder: () => Promise<OrderPreviewPayload>;
  onPlaceOrder: (confirmationId: string, highValueConfirm: boolean) => Promise<OrderDetailPayload>;
  onViewOrderInOrders: (orderId: string) => void;
  onBrowseRestaurants?: () => void;
  onCloseMobile?: () => void;
}

export const CartPanel: React.FC<CartPanelProps> = ({
  cart,
  user,
  busy,
  onUpdateQuantity,
  onRemoveItem,
  onClearCart,
  onPreviewOrder,
  onPlaceOrder,
  onViewOrderInOrders,
  onBrowseRestaurants,
  onCloseMobile,
}) => {
  const [preview, setPreview] = useState<OrderPreviewPayload | null>(null);
  const [highValueAcknowledged, setHighValueAcknowledged] = useState(false);
  const [needsSecondStepHighValue, setNeedsSecondStepHighValue] = useState(false);
  const [placedOrder, setPlacedOrder] = useState<OrderDetailPayload | null>(null);
  const [actionBusy, setActionBusy] = useState<'preview' | 'place' | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Invalidate any stale preview whenever the cart contents or total change
  const cartSignature = useMemo(() => {
    if (!cart) return '';
    return `${cart.restaurant_id ?? ''}:${cart.total}:${cart.items
      .map((i) => `${i.dish_id}x${i.quantity}`)
      .join(',')}`;
  }, [cart]);

  useEffect(() => {
    setPreview(null);
    setHighValueAcknowledged(false);
    setNeedsSecondStepHighValue(false);
    setError(null);
  }, [cartSignature]);

  const itemCount = cart?.items.reduce((acc, item) => acc + item.quantity, 0) ?? 0;

  const safetySummary = useMemo(() => {
    if (!cart || !user || cart.items.length === 0) {
      return { allergenOk: true, dietOk: true, issues: [] as string[] };
    }
    const issues: string[] = [];
    let allergenOk = true;
    let dietOk = true;
    const blocked = new Set(user.allergens);
    for (const item of cart.items) {
      const conflicts = item.allergens.filter((a) => blocked.has(a));
      if (conflicts.length > 0) {
        allergenOk = false;
        issues.push(
          `${item.name} contains ${conflicts.map(formatAllergenLabel).join(', ')}`,
        );
      }
      if (user.diet === 'veg' && item.veg_type !== 'veg') {
        dietOk = false;
        issues.push(`${item.name} is not vegetarian`);
      } else if (user.diet === 'jain' && (item.veg_type !== 'veg' || !item.jain_friendly)) {
        dietOk = false;
        issues.push(`${item.name} is not Jain-friendly`);
      } else if (user.diet === 'egg' && item.veg_type === 'nonveg') {
        dietOk = false;
        issues.push(`${item.name} is non-vegetarian`);
      }
    }
    return { allergenOk, dietOk, issues };
  }, [cart, user]);

  const handlePreview = async () => {
    setError(null);
    setPlacedOrder(null);
    setActionBusy('preview');
    try {
      const nextPreview = await onPreviewOrder();
      setPreview(nextPreview);
      setHighValueAcknowledged(false);
      setNeedsSecondStepHighValue(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to preview order.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleConfirmOrder = async () => {
    if (!preview) return;
    setError(null);

    if (preview.requires_high_value_confirm && !needsSecondStepHighValue) {
      setNeedsSecondStepHighValue(true);
      return;
    }

    if (preview.requires_high_value_confirm && !highValueAcknowledged) {
      setError('Please tick the high-value order approval box before placing this order.');
      return;
    }

    setActionBusy('place');
    try {
      const detail = await onPlaceOrder(
        preview.confirmation_id,
        preview.requires_high_value_confirm && highValueAcknowledged,
      );
      setPlacedOrder(detail);
      setPreview(null);
      setHighValueAcknowledged(false);
      setNeedsSecondStepHighValue(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to place order.');
    } finally {
      setActionBusy(null);
    }
  };

  const freeDeliveryThreshold = 499;
  const amountForFreeDelivery =
    cart && cart.subtotal > 0 && cart.subtotal < freeDeliveryThreshold
      ? freeDeliveryThreshold - cart.subtotal
      : 0;

  return (
    <aside className="flex h-full flex-col bg-surface">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-rule px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-ink">Your Cart</h2>
            {itemCount > 0 && (
              <span className="font-mono-tabular text-[12px] text-muted">
                · {itemCount} item{itemCount === 1 ? '' : 's'}
              </span>
            )}
          </div>
          {cart?.restaurant_name ? (
            <p className="mt-0.5 truncate text-[12.5px] text-muted">
              {cart.restaurant_name}
              {cart.eta_minutes ? ` · ~${cart.eta_minutes} min` : ''}
            </p>
          ) : (
            <p className="mt-0.5 text-[12.5px] text-muted">
              Single-restaurant live basket
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {cart && cart.items.length > 0 && (
            <button
              type="button"
              disabled={busy || actionBusy !== null}
              onClick={() => onClearCart()}
              className="rounded px-2 py-1 text-[12px] font-medium text-muted transition-colors hover:bg-surface-subtle hover:text-danger disabled:opacity-50"
            >
              Clear
            </button>
          )}
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-rule text-muted hover:text-ink"
              aria-label="Close cart"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable body */}
      <div className="editorial-scroll flex-1 overflow-y-auto px-5 py-4">
        {/* Order Receipt State */}
        {placedOrder && (
          <div className="rounded-md border border-ok/35 bg-ok/5 p-4">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
              <div className="min-w-0 flex-1">
                <h3 className="font-sans text-sm font-semibold text-ink">
                  Order placed successfully
                </h3>
                <p className="font-mono-tabular mt-1 text-[12px] text-muted">
                  {placedOrder.order.id} · {formatInr(placedOrder.order.total)} · ~
                  {placedOrder.order.eta_minutes} min
                </p>
                <p className="mt-1.5 text-[12.5px] text-muted">
                  Delivering to {placedOrder.order.delivery_address}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onViewOrderInOrders(placedOrder.order.id)}
                    className="rounded-md bg-ink px-3 py-1.5 text-[12.5px] font-medium text-white transition-colors hover:bg-ink/85"
                  >
                    View in Orders
                  </button>
                  <button
                    type="button"
                    onClick={() => setPlacedOrder(null)}
                    className="text-[12px] font-medium text-muted hover:text-ink"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Empty cart state */}
        {(!cart || cart.items.length === 0) && !placedOrder && (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <ShoppingBag className="h-8 w-8 text-rule" />
            <h3 className="mt-3 font-display text-lg font-medium text-ink">
              Your table is empty
            </h3>
            <p className="mt-1.5 max-w-[230px] text-[13px] leading-relaxed text-muted">
              Ask the assistant for dishes matching your diet and budget, or pick directly from the catalog.
            </p>
            {onBrowseRestaurants && (
              <button
                type="button"
                onClick={onBrowseRestaurants}
                className="mt-4 rounded-md border border-rule bg-canvas px-3.5 py-1.5 text-[12.5px] font-medium text-ink transition-colors hover:border-ink/30"
              >
                Browse Restaurants
              </button>
            )}
          </div>
        )}

        {/* Cart items */}
        {cart && cart.items.length > 0 && (
          <div className="space-y-4">
            <ul className="divide-y divide-rule">
              {cart.items.map((item) => (
                <li key={item.dish_id} className="py-3 first:pt-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-medium leading-snug text-ink">
                        {item.name}
                      </p>
                      <p className="mt-0.5 text-[11.5px] text-muted">
                        {formatDietLabel(item.veg_type)}
                        {item.jain_friendly ? ' · Jain' : ''}
                        {' · '}
                        <span className="font-mono-tabular">
                          {formatInr(item.unit_price)}
                        </span>{' '}
                        each
                      </p>
                      {item.allergens.length > 0 && (
                        <p className="mt-0.5 text-[11px] text-muted">
                          Contains: {item.allergens.map(formatAllergenLabel).join(', ')}
                        </p>
                      )}
                    </div>
                    <span className="font-mono-tabular shrink-0 text-[13px] font-semibold text-ink">
                      {formatInr(item.line_total)}
                    </span>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between">
                    <div className="inline-flex items-center rounded-md border border-rule bg-canvas">
                      <button
                        type="button"
                        disabled={busy || actionBusy !== null}
                        onClick={() =>
                          item.quantity <= 1
                            ? onRemoveItem(item.dish_id)
                            : onUpdateQuantity(item.dish_id, item.quantity - 1)
                        }
                        className="flex h-7 w-7 items-center justify-center text-ink transition-colors hover:bg-surface-subtle disabled:opacity-50"
                        aria-label={`Decrease quantity of ${item.name}`}
                      >
                        <Minus className="h-3 w-3" />
                      </button>
                      <span className="font-mono-tabular w-7 text-center text-[12px] font-medium text-ink">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={busy || actionBusy !== null || item.quantity >= 20}
                        onClick={() => onUpdateQuantity(item.dish_id, item.quantity + 1)}
                        className="flex h-7 w-7 items-center justify-center text-ink transition-colors hover:bg-surface-subtle disabled:opacity-50"
                        aria-label={`Increase quantity of ${item.name}`}
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={busy || actionBusy !== null}
                      onClick={() => onRemoveItem(item.dish_id)}
                      className="flex items-center gap-1 text-[11.5px] text-muted transition-colors hover:text-danger disabled:opacity-50"
                      aria-label={`Remove ${item.name}`}
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Remove</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>

            {/* Safety & Budget Summary */}
            <div className="border-t border-rule pt-3 text-[12px]">
              <div className="flex items-start gap-2">
                {safetySummary.allergenOk && safetySummary.dietOk ? (
                  <>
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" />
                    <span className="text-ink">
                      Verified for {user ? formatDietLabel(user.diet) : 'profile'} diet
                      {user && user.allergens.length > 0
                        ? ` · no ${user.allergens.map(formatAllergenLabel).join(', ')}`
                        : ''}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                    <span className="text-danger">{safetySummary.issues.join('; ')}</span>
                  </>
                )}
              </div>

              {cart.budget_status === 'over_budget' && cart.budget_limit !== null && (
                <p className="mt-1.5 text-warn">
                  Over your {formatInr(cart.budget_limit)} default budget by{' '}
                  <span className="font-mono-tabular">
                    {formatInr(cart.total - cart.budget_limit)}
                  </span>
                  .
                </p>
              )}
              {cart.budget_status === 'within_budget' && cart.budget_limit !== null && (
                <p className="mt-1.5 text-muted">
                  Within your {formatInr(cart.budget_limit)} budget.
                </p>
              )}
              {amountForFreeDelivery > 0 && (
                <p className="mt-1 text-muted">
                  Add <span className="font-mono-tabular">{formatInr(amountForFreeDelivery)}</span>{' '}
                  more for free delivery.
                </p>
              )}
            </div>

            {/* Bill Breakdown */}
            <div className="space-y-1.5 border-t border-rule pt-3 text-[13px]">
              <div className="flex justify-between text-muted">
                <span>Subtotal</span>
                <span className="font-mono-tabular text-ink">
                  {formatInr(cart.subtotal)}
                </span>
              </div>
              <div className="flex justify-between text-muted">
                <span>Delivery fee</span>
                <span className="font-mono-tabular text-ink">
                  {cart.delivery_fee === 0 ? 'Free' : formatInr(cart.delivery_fee)}
                </span>
              </div>
              <div className="flex justify-between text-muted">
                <span>GST (5%)</span>
                <span className="font-mono-tabular text-ink">{formatInr(cart.tax)}</span>
              </div>
              <div className="flex justify-between border-t border-rule pt-2 text-[14.5px] font-semibold text-ink">
                <span>Total</span>
                <span className="font-mono-tabular">{formatInr(cart.total)}</span>
              </div>
            </div>

            {/* Preview Confirmation Panel */}
            {preview && (
              <div className="rounded-md border border-accent/35 bg-accent-soft/55 p-3.5 text-[12.5px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-ink">Order Preview Ready</span>
                  <span className="font-mono-tabular text-[11px] text-muted">
                    Expires {formatTimeShort(preview.expires_at)}
                  </span>
                </div>
                <p className="mt-1.5 text-muted">
                  Delivery to: <span className="text-ink">{preview.delivery_address}</span>
                </p>
                <p className="mt-1 text-muted">
                  Estimated arrival:{' '}
                  <span className="font-mono-tabular text-ink">
                    ~{preview.eta_minutes} min
                  </span>{' '}
                  · Final bill:{' '}
                  <span className="font-mono-tabular font-semibold text-ink">
                    {formatInr(preview.total)}
                  </span>
                </p>
                <p className="font-mono-tabular mt-1 text-[10.5px] text-muted">
                  ID: {preview.confirmation_id}
                </p>

                {preview.requires_high_value_confirm && (
                  <div className="mt-3 rounded border border-warn/40 bg-surface p-2.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />
                      <div>
                        <p className="font-medium text-ink">
                          High-value order approval required (above ₹2,000)
                        </p>
                        {needsSecondStepHighValue ? (
                          <label className="mt-2 flex cursor-pointer items-start gap-2 text-[12px] text-ink">
                            <input
                              type="checkbox"
                              checked={highValueAcknowledged}
                              onChange={(e) => setHighValueAcknowledged(e.target.checked)}
                              className="mt-0.5 accent-accent"
                            />
                            <span>
                              I explicitly approve placing this{' '}
                              <span className="font-mono-tabular font-semibold">
                                {formatInr(preview.total)}
                              </span>{' '}
                              order.
                            </span>
                          </label>
                        ) : (
                          <p className="mt-1 text-[11.5px] text-muted">
                            Clicking below will open the final high-value verification step.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {error && (
              <p className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-[12.5px] text-danger">
                {error}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Footer Checkout Action */}
      {cart && cart.items.length > 0 && (
        <div className="border-t border-rule bg-surface px-5 py-4">
          {!preview ? (
            <button
              type="button"
              disabled={busy || actionBusy !== null}
              onClick={handlePreview}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-accent px-4 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {actionBusy === 'preview' && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>Preview Order</span>
              <span className="font-mono-tabular">· {formatInr(cart.total)}</span>
            </button>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                disabled={
                  busy ||
                  actionBusy !== null ||
                  (preview.requires_high_value_confirm &&
                    needsSecondStepHighValue &&
                    !highValueAcknowledged)
                }
                onClick={handleConfirmOrder}
                className="flex w-full items-center justify-center gap-2 rounded-md bg-ink px-4 py-2.5 text-[13.5px] font-semibold text-white transition-colors hover:bg-ink/85 disabled:opacity-50"
              >
                {actionBusy === 'place' && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {preview.requires_high_value_confirm && !needsSecondStepHighValue
                    ? 'Review High-Value Approval'
                    : 'Confirm & Place Order'}
                </span>
              </button>
              <button
                type="button"
                disabled={actionBusy !== null}
                onClick={() => {
                  setPreview(null);
                  setNeedsSecondStepHighValue(false);
                  setHighValueAcknowledged(false);
                }}
                className="w-full py-1 text-[12px] font-medium text-muted hover:text-ink"
              >
                Back to cart
              </button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
