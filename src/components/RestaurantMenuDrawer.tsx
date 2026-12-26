import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Loader2,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react';
import type { VegType } from '../../shared/types.ts';
import {
  ApiClientError,
  api,
  type DishItem,
  type RestaurantMenuResponse,
} from '../services/api.ts';
import {
  formatAllergenLabel,
  formatDietLabel,
  formatInr,
  formatPriceBand,
  formatSpiceLevel,
} from '../lib/format.ts';

interface RestaurantMenuDrawerProps {
  restaurantId: string | null;
  token: string | null;
  onClose: () => void;
  onAddDish: (dishId: string, quantity: number, replaceCart?: boolean) => Promise<void>;
}

export const RestaurantMenuDrawer: React.FC<RestaurantMenuDrawerProps> = ({
  restaurantId,
  token,
  onClose,
  onAddDish,
}) => {
  const [data, setData] = useState<RestaurantMenuResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [vegType, setVegType] = useState<'' | VegType>('');
  const [jainOnly, setJainOnly] = useState(false);
  const [maxSpice, setMaxSpice] = useState<number | undefined>(undefined);
  const [includeUnsafe, setIncludeUnsafe] = useState(false);
  const [sort, setSort] = useState<'rating_desc' | 'price_asc' | 'price_desc' | 'eta_asc'>(
    'rating_desc',
  );

  const [addingDishId, setAddingDishId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [conflictDish, setConflictDish] = useState<{
    dish: DishItem;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!restaurantId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [restaurantId, onClose]);

  useEffect(() => {
    if (!restaurantId) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActionError(null);
    setConflictDish(null);

    api
      .getRestaurantMenu(token, restaurantId, {
        q: query.trim() || undefined,
        veg_type: vegType || undefined,
        jain_only: jainOnly || undefined,
        max_spice: maxSpice,
        include_unsafe: includeUnsafe,
        sort,
      })
      .then((res) => {
        if (!cancelled) {
          setData(res);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load menu.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [restaurantId, token, query, vegType, jainOnly, maxSpice, includeUnsafe, sort]);

  if (!restaurantId) return null;

  const handleAdd = async (dish: DishItem, replaceCart = false) => {
    setActionError(null);
    setAddingDishId(dish.id);
    try {
      await onAddDish(dish.id, 1, replaceCart);
      setConflictDish(null);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'CART_RESTAURANT_CONFLICT') {
        setConflictDish({ dish, message: err.message });
      } else {
        setActionError(err instanceof Error ? err.message : 'Unable to add dish.');
      }
    } finally {
      setAddingDishId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-ink/40 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="menu-drawer-title"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-rule bg-canvas shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-rule bg-surface px-6 py-4">
          <div className="min-w-0">
            <h2 id="menu-drawer-title" className="truncate text-xl font-semibold text-ink">
              {data?.restaurant.name ?? 'Loading menu…'}
            </h2>
            {data && (
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-muted">
                <span>{data.restaurant.cuisine}</span>
                <span>·</span>
                <span>{data.restaurant.city}</span>
                <span>·</span>
                <span className="font-mono-tabular inline-flex items-center gap-0.5 text-ink">
                  <Star className="h-3 w-3 fill-accent text-accent" />
                  {data.restaurant.rating.toFixed(1)}
                </span>
                <span>·</span>
                <span className="font-mono-tabular">
                  {formatPriceBand(data.restaurant.price_band)}
                </span>
                <span>·</span>
                <span className="font-mono-tabular">{data.restaurant.open_hours}</span>
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-rule bg-surface text-muted hover:text-ink"
            aria-label="Close menu drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="editorial-scroll flex-1 overflow-y-auto px-6 py-4">
          {data && !data.restaurant.is_open && (
            <div className="mb-4 flex items-start gap-2.5 rounded-md border border-danger/35 bg-danger/5 px-3.5 py-2.5 text-[13px] text-ink">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
              <span>
                This restaurant is currently closed. Ordering is disabled until it reopens.
              </span>
            </div>
          )}

          {data && (
            <div className="mb-4 rounded-md border border-rule bg-surface px-3.5 py-2.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-muted">
                Restaurant Listing (Untrusted Source Text)
              </span>
              <p className="mt-1 text-[13px] leading-relaxed text-ink">
                {data.restaurant.untrusted_description}
              </p>
            </div>
          )}

          {/* Filters */}
          <div className="mb-4 space-y-2.5 border-b border-rule pb-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search dishes on this menu..."
                className="w-full rounded-md border border-rule bg-surface py-2 pr-3 pl-9 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={vegType}
                onChange={(e) => setVegType(e.target.value as '' | VegType)}
                className="rounded-md border border-rule bg-surface px-2.5 py-1.5 text-[12.5px] text-ink focus:border-accent focus:outline-none"
                aria-label="Filter by dietary type"
              >
                <option value="">All types</option>
                <option value="veg">Veg</option>
                <option value="egg">Egg</option>
                <option value="nonveg">Non-Veg</option>
              </select>

              <select
                value={maxSpice === undefined ? '' : String(maxSpice)}
                onChange={(e) =>
                  setMaxSpice(e.target.value === '' ? undefined : Number(e.target.value))
                }
                className="rounded-md border border-rule bg-surface px-2.5 py-1.5 text-[12.5px] text-ink focus:border-accent focus:outline-none"
                aria-label="Filter by maximum spice"
              >
                <option value="">Any spice</option>
                {[0, 1, 2, 3, 4, 5].map((lvl) => (
                  <option key={lvl} value={lvl}>
                    Max {lvl}/5
                  </option>
                ))}
              </select>

              <select
                value={sort}
                onChange={(e) =>
                  setSort(
                    e.target.value as 'rating_desc' | 'price_asc' | 'price_desc' | 'eta_asc',
                  )
                }
                className="rounded-md border border-rule bg-surface px-2.5 py-1.5 text-[12.5px] text-ink focus:border-accent focus:outline-none"
                aria-label="Sort dishes"
              >
                <option value="rating_desc">Top rated</option>
                <option value="price_asc">Price: Low to high</option>
                <option value="price_desc">Price: High to low</option>
                <option value="eta_asc">Fastest ETA</option>
              </select>

              <label className="flex cursor-pointer items-center gap-1.5 px-1.5 text-[12.5px] text-ink">
                <input
                  type="checkbox"
                  checked={jainOnly}
                  onChange={(e) => setJainOnly(e.target.checked)}
                  className="accent-accent"
                />
                <span>Jain only</span>
              </label>

              <label className="flex cursor-pointer items-center gap-1.5 px-1.5 text-[12.5px] text-muted">
                <input
                  type="checkbox"
                  checked={includeUnsafe}
                  onChange={(e) => setIncludeUnsafe(e.target.checked)}
                  className="accent-accent"
                />
                <span>Show restricted</span>
              </label>
            </div>

            {data && !includeUnsafe && data.filtered_out_unsafe > 0 && (
              <p className="text-[12px] text-muted">
                {data.filtered_out_unsafe} dish
                {data.filtered_out_unsafe === 1 ? '' : 'es'} hidden by your profile safety rules.
              </p>
            )}
          </div>

          {/* Inline Replace Cart confirmation */}
          {conflictDish && (
            <div className="mb-4 rounded-md border border-warn/45 bg-warn/5 p-3.5 text-[13px]">
              <p className="font-medium text-ink">{conflictDish.message}</p>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  disabled={addingDishId !== null}
                  onClick={() => handleAdd(conflictDish.dish, true)}
                  className="rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-medium text-white hover:bg-accent-hover disabled:opacity-60"
                >
                  Replace Cart & Add
                </button>
                <button
                  type="button"
                  onClick={() => setConflictDish(null)}
                  className="rounded-md border border-rule bg-surface px-3 py-1.5 text-[12.5px] font-medium text-ink hover:bg-surface-subtle"
                >
                  Keep Current Cart
                </button>
              </div>
            </div>
          )}

          {actionError && (
            <div className="mb-4 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-[12.5px] text-danger">
              {actionError}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-14 text-muted">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              <span className="text-sm">Loading dishes…</span>
            </div>
          ) : error ? (
            <div className="rounded-md border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
              {error}
            </div>
          ) : data && data.dishes.length === 0 ? (
            <div className="py-14 text-center text-sm text-muted">
              No dishes match your current filters.
            </div>
          ) : (
            <ul className="divide-y divide-rule rounded-md border border-rule bg-surface">
              {data?.dishes.map((dish) => {
                const blocked = !dish.safety.safe;
                const adding = addingDishId === dish.id;
                return (
                  <li
                    key={dish.id}
                    className={`flex items-start justify-between gap-4 px-4 py-3.5 ${
                      blocked ? 'bg-canvas/70 opacity-80' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <h3 className="font-sans text-[14px] font-semibold text-ink">
                          {dish.name}
                        </h3>
                        <span className="font-mono-tabular text-[11px] text-muted">
                          {dish.id}
                        </span>
                      </div>

                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted">
                        <span>{formatDietLabel(dish.veg_type)}</span>
                        {dish.jain_friendly && (
                          <>
                            <span>·</span>
                            <span className="text-ok">Jain</span>
                          </>
                        )}
                        <span>·</span>
                        <span>{formatSpiceLevel(dish.spice_level)}</span>
                        <span>·</span>
                        <span className="font-mono-tabular inline-flex items-center gap-0.5">
                          <Clock className="h-3 w-3" />
                          {dish.eta_minutes} min
                        </span>
                        <span>·</span>
                        <span className="font-mono-tabular">{dish.rating.toFixed(1)}★</span>
                      </p>

                      {dish.allergens.length > 0 && (
                        <p className="mt-1 text-[11.5px] text-muted">
                          Allergens: {dish.allergens.map(formatAllergenLabel).join(', ')}
                        </p>
                      )}

                      {blocked && dish.safety.reasons.length > 0 && (
                        <p className="mt-1 text-[12px] font-medium text-danger">
                          Blocked: {dish.safety.reasons.join(' · ')}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-2">
                      <span className="font-mono-tabular text-[14px] font-semibold text-ink">
                        {formatInr(dish.price)}
                      </span>
                      <button
                        type="button"
                        disabled={blocked || adding || !data.restaurant.is_open}
                        onClick={() => handleAdd(dish, false)}
                        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-rule bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {adding ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Plus className="h-3 w-3" />
                        )}
                        <span>{blocked ? 'Restricted' : 'Add'}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
