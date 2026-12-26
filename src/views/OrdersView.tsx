import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FastForward,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type { OrderStatus } from '../../shared/types.ts';
import { api, type OrderDetailPayload, type OrderListItem } from '../services/api.ts';
import {
  formatDateTime,
  formatInr,
  formatOrderStatus,
} from '../lib/format.ts';

interface OrdersViewProps {
  token: string | null;
  orders: OrderListItem[];
  selectedOrderId: string | null;
  onSelectOrder: (orderId: string) => void;
  onRefreshOrders: () => Promise<void>;
  onBrowseRestaurants: () => void;
}

const NEXT_STATUS_LABEL: Record<string, string> = {
  placed: 'Advance to Confirmed',
  confirmed: 'Advance to Preparing',
  preparing: 'Advance to Out for Delivery',
  out_for_delivery: 'Advance to Delivered',
};

const ACTIVE_STEPS: OrderStatus[] = [
  'placed',
  'confirmed',
  'preparing',
  'out_for_delivery',
  'delivered',
];

function statusTextColor(status: OrderStatus): string {
  switch (status) {
    case 'delivered':
      return 'text-ok';
    case 'cancelled':
      return 'text-danger';
    case 'out_for_delivery':
      return 'text-accent';
    default:
      return 'text-ink';
  }
}

export const OrdersView: React.FC<OrdersViewProps> = ({
  token,
  orders,
  selectedOrderId,
  onSelectOrder,
  onRefreshOrders,
  onBrowseRestaurants,
}) => {
  const [detail, setDetail] = useState<OrderDetailPayload | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [actionBusy, setActionBusy] = useState<'cancel' | 'simulate' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const activeId = selectedOrderId ?? orders[0]?.id ?? null;

  useEffect(() => {
    if (!token || !activeId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setDetailError(null);
    setActionError(null);
    setShowCancelForm(false);
    setCancelReason('');

    api
      .getOrder(token, activeId)
      .then((res) => {
        if (!cancelled) {
          setDetail(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setDetailError(err instanceof Error ? err.message : 'Unable to load order details.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingDetail(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [token, activeId]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshOrders();
      if (token && activeId) {
        const res = await api.getOrder(token, activeId);
        setDetail(res);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleCancel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || !detail) return;
    setActionBusy('cancel');
    setActionError(null);
    try {
      const updated = await api.cancelOrder(
        token,
        detail.order.id,
        cancelReason.trim() || undefined,
      );
      setDetail(updated);
      setShowCancelForm(false);
      setCancelReason('');
      await onRefreshOrders();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to cancel order.');
    } finally {
      setActionBusy(null);
    }
  };

  const handleSimulate = async () => {
    if (!token || !detail) return;
    setActionBusy('simulate');
    setActionError(null);
    try {
      const updated = await api.simulateOrder(token, detail.order.id);
      setDetail(updated);
      await onRefreshOrders();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to simulate next status.');
    } finally {
      setActionBusy(null);
    }
  };

  const canCancel =
    detail?.order.status === 'placed' || detail?.order.status === 'confirmed';
  const nextLabel = detail ? NEXT_STATUS_LABEL[detail.order.status] : undefined;

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-rule pb-6">
        <div>
          <h1 className="text-[30px] font-semibold tracking-[-0.02em] text-ink sm:text-[34px]">
            Orders
          </h1>
          <p className="mt-1.5 text-[14.5px] text-muted">
            Track live delivery milestones, inspect bills, or step through demo statuses.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={handleRefresh}
          className="inline-flex items-center gap-2 rounded-md border border-rule bg-surface px-3.5 py-2 text-[13px] font-medium text-ink hover:border-ink/30 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {orders.length === 0 ? (
        <div className="mt-10 rounded-lg border border-rule bg-surface px-6 py-16 text-center">
          <h2 className="font-display text-2xl font-medium text-ink">No orders yet</h2>
          <p className="mt-2 text-[14px] text-muted">
            Place an order through the Assistant or Browse menus to track it here.
          </p>
          <button
            type="button"
            onClick={onBrowseRestaurants}
            className="mt-5 rounded-md bg-accent px-4 py-2 text-[13.5px] font-medium text-white hover:bg-accent-hover"
          >
            Browse Restaurants
          </button>
        </div>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-12">
          {/* Left: Order List */}
          <div className="space-y-2.5 lg:col-span-4">
            <h2 className="font-sans text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">
              Recent Orders ({orders.length})
            </h2>
            <ul className="space-y-2">
              {orders.map((ord) => {
                const isSelected = ord.id === activeId;
                return (
                  <li key={ord.id}>
                    <button
                      type="button"
                      onClick={() => onSelectOrder(ord.id)}
                      className={`w-full rounded-md border px-4 py-3 text-left transition-colors ${
                        isSelected
                          ? 'border-accent bg-surface'
                          : 'border-rule bg-surface/60 hover:border-ink/30 hover:bg-surface'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="truncate font-display text-[17px] font-semibold text-ink">
                          {ord.restaurant_name ?? ord.restaurant_id}
                        </span>
                        <span className="font-mono-tabular shrink-0 text-[13.5px] font-semibold text-ink">
                          {formatInr(ord.total)}
                        </span>
                      </div>
                      <p className="mt-1 flex items-center justify-between gap-2 text-[12px]">
                        <span className={`font-medium ${statusTextColor(ord.status)}`}>
                          {formatOrderStatus(ord.status)}
                        </span>
                        <span className="font-mono-tabular text-muted">
                          {formatDateTime(ord.placed_at)}
                        </span>
                      </p>
                      <p className="font-mono-tabular mt-1 text-[11px] text-muted">
                        {ord.id} · {ord.items.reduce((s, i) => s + i.quantity, 0)} item(s)
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Right: Order Detail & Timeline */}
          <div className="lg:col-span-8">
            {loadingDetail ? (
              <div className="flex items-center justify-center rounded-lg border border-rule bg-surface py-20 text-muted">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                <span className="text-sm">Loading order details…</span>
              </div>
            ) : detailError ? (
              <div className="rounded-lg border border-danger/30 bg-danger/5 p-5 text-sm text-danger">
                {detailError}
              </div>
            ) : detail ? (
              <div className="space-y-6 rounded-lg border border-rule bg-surface p-6">
                {/* Summary Header */}
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-5">
                  <div>
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <h2 className="font-display text-2xl font-semibold text-ink">
                        {detail.restaurant_name ?? detail.order.restaurant_id}
                      </h2>
                      <span
                        className={`text-[13px] font-semibold ${statusTextColor(detail.order.status)}`}
                      >
                        · {formatOrderStatus(detail.order.status)}
                      </span>
                    </div>
                    <p className="font-mono-tabular mt-1 text-[12px] text-muted">
                      {detail.order.id} · Placed {formatDateTime(detail.order.placed_at)} · ETA ~
                      {detail.order.eta_minutes} min
                    </p>
                    <p className="mt-1.5 text-[13px] text-muted">
                      Delivering to: <span className="text-ink">{detail.order.delivery_address}</span>
                    </p>
                    {detail.order.cancel_reason && (
                      <p className="mt-1 text-[12.5px] text-danger">
                        Cancellation reason: {detail.order.cancel_reason}
                      </p>
                    )}
                  </div>

                  <div className="text-right">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                      Total Paid
                    </span>
                    <p className="font-mono-tabular text-2xl font-semibold text-ink">
                      {formatInr(detail.order.total)}
                    </p>
                  </div>
                </div>

                {/* Progress Stepper (when not cancelled) */}
                {detail.order.status !== 'cancelled' && (
                  <div className="overflow-x-auto pb-1">
                    <ol className="flex min-w-[460px] items-center justify-between gap-2">
                      {ACTIVE_STEPS.map((step, idx) => {
                        const currentIdx = ACTIVE_STEPS.indexOf(detail.order.status);
                        const reached = idx <= currentIdx;
                        return (
                          <li key={step} className="flex flex-1 flex-col items-start">
                            <div className="flex w-full items-center gap-2">
                              <span
                                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                                  reached ? 'bg-accent' : 'bg-rule'
                                }`}
                              />
                              {idx < ACTIVE_STEPS.length - 1 && (
                                <span
                                  className={`h-[2px] flex-1 ${
                                    idx < currentIdx ? 'bg-accent' : 'bg-rule'
                                  }`}
                                />
                              )}
                            </div>
                            <span
                              className={`mt-2 text-[11.5px] whitespace-nowrap ${
                                reached ? 'font-medium text-ink' : 'text-muted'
                              }`}
                            >
                              {formatOrderStatus(step)}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  </div>
                )}

                {/* Actions: Demo Status Simulator & Cancel */}
                {(nextLabel || canCancel) && (
                  <div className="rounded-md border border-rule bg-canvas/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      {nextLabel && (
                        <div>
                          <p className="text-[12.5px] font-semibold text-ink">
                            Demo Status Simulator
                          </p>
                          <p className="text-[11.5px] text-muted">
                            Simulated progression for testing order tracking events.
                          </p>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        {nextLabel && (
                          <button
                            type="button"
                            disabled={actionBusy !== null}
                            onClick={handleSimulate}
                            className="inline-flex items-center gap-1.5 rounded-md bg-ink px-3.5 py-2 text-[12.5px] font-medium text-white hover:bg-ink/85 disabled:opacity-55"
                          >
                            {actionBusy === 'simulate' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <FastForward className="h-3.5 w-3.5" />
                            )}
                            {nextLabel}
                          </button>
                        )}
                        {canCancel && !showCancelForm && (
                          <button
                            type="button"
                            disabled={actionBusy !== null}
                            onClick={() => setShowCancelForm(true)}
                            className="rounded-md border border-danger/40 bg-surface px-3.5 py-2 text-[12.5px] font-medium text-danger hover:bg-danger/5 disabled:opacity-55"
                          >
                            Cancel Order
                          </button>
                        )}
                      </div>
                    </div>

                    {showCancelForm && (
                      <form onSubmit={handleCancel} className="mt-3 flex flex-wrap gap-2 border-t border-rule pt-3">
                        <input
                          type="text"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="Optional cancellation reason..."
                          className="min-w-[200px] flex-1 rounded-md border border-rule bg-surface px-3 py-1.5 text-[13px] text-ink focus:border-accent focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={actionBusy !== null}
                          className="rounded-md bg-danger px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-danger/90 disabled:opacity-55"
                        >
                          {actionBusy === 'cancel' ? 'Cancelling…' : 'Confirm Cancel'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCancelForm(false)}
                          className="rounded-md border border-rule bg-surface px-3 py-1.5 text-[12.5px] font-medium text-ink hover:bg-surface-subtle"
                        >
                          Keep Order
                        </button>
                      </form>
                    )}

                    {actionError && (
                      <p className="mt-2.5 text-[12.5px] text-danger">{actionError}</p>
                    )}
                  </div>
                )}

                {/* Items & Bill */}
                <div className="grid gap-6 md:grid-cols-2">
                  <div>
                    <h3 className="font-sans text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">
                      Items Ordered
                    </h3>
                    <ul className="mt-2.5 divide-y divide-rule border-t border-b border-rule">
                      {detail.order.items.map((item) => (
                        <li
                          key={item.dish_id}
                          className="flex items-start justify-between gap-3 py-2.5 text-[13px]"
                        >
                          <div>
                            <p className="font-medium text-ink">
                              <span className="font-mono-tabular text-muted">
                                {item.quantity}×{' '}
                              </span>
                              {item.name}
                            </p>
                            <p className="font-mono-tabular text-[11.5px] text-muted">
                              {formatInr(item.unit_price)} each
                            </p>
                          </div>
                          <span className="font-mono-tabular font-medium text-ink">
                            {formatInr(item.line_total)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 space-y-1 text-[13px]">
                      <div className="flex justify-between text-muted">
                        <span>Subtotal</span>
                        <span className="font-mono-tabular text-ink">
                          {formatInr(detail.order.subtotal)}
                        </span>
                      </div>
                      <div className="flex justify-between text-muted">
                        <span>Delivery fee</span>
                        <span className="font-mono-tabular text-ink">
                          {detail.order.delivery_fee === 0
                            ? 'Free'
                            : formatInr(detail.order.delivery_fee)}
                        </span>
                      </div>
                      <div className="flex justify-between text-muted">
                        <span>GST (5%)</span>
                        <span className="font-mono-tabular text-ink">
                          {formatInr(detail.order.tax)}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-rule pt-2 font-semibold text-ink">
                        <span>Total</span>
                        <span className="font-mono-tabular">
                          {formatInr(detail.order.total)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Event Timeline */}
                  <div>
                    <h3 className="font-sans text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">
                      Event Timeline
                    </h3>
                    <ol className="mt-2.5 space-y-3 border-l border-rule pl-4">
                      {detail.events.map((evt) => (
                        <li key={evt.id} className="relative">
                          <span className="absolute top-1 -left-[21px] flex h-2.5 w-2.5 items-center justify-center rounded-full bg-surface">
                            {evt.status === 'delivered' ? (
                              <CheckCircle2 className="h-3 w-3 text-ok" />
                            ) : evt.status === 'cancelled' ? (
                              <XCircle className="h-3 w-3 text-danger" />
                            ) : (
                              <Clock className="h-3 w-3 text-accent" />
                            )}
                          </span>
                          <p className="text-[13px] font-medium text-ink">
                            {formatOrderStatus(evt.status)}
                          </p>
                          {evt.note && (
                            <p className="text-[12px] text-muted">{evt.note}</p>
                          )}
                          <p className="font-mono-tabular text-[11px] text-muted">
                            {formatDateTime(evt.created_at)}
                          </p>
                        </li>
                      ))}
                    </ol>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </main>
  );
};
