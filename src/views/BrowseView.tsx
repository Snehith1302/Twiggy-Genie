import React, { useEffect, useState } from 'react';
import { Clock, RotateCcw, Search, Star } from 'lucide-react';
import {
  ALLERGENS,
  CITIES,
  type Allergen,
  type UserProfile,
} from '../../shared/types.ts';
import { api, type RestaurantCardData } from '../services/api.ts';
import {
  formatAllergenLabel,
  formatPriceBand,
  getCuisineImage,
  getCuisinePalette,
} from '../lib/format.ts';

const CUISINES = [
  'South Indian',
  'North Indian',
  'Biryani',
  'Chinese',
  'Street Food',
  'Healthy',
  'Seafood',
  'Desserts',
] as const;

interface BrowseViewProps {
  token: string | null;
  user: UserProfile | null;
  onSelectRestaurant: (restaurantId: string) => void;
}

export const BrowseView: React.FC<BrowseViewProps> = ({
  token,
  user,
  onSelectRestaurant,
}) => {
  const [restaurants, setRestaurants] = useState<RestaurantCardData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [city, setCity] = useState<string>(user?.city ?? '');
  const [cuisine, setCuisine] = useState('');
  const [vegOnly, setVegOnly] = useState(false);
  const [jainOnly, setJainOnly] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const [maxSpice, setMaxSpice] = useState<number | undefined>(undefined);
  const [excludedAllergens, setExcludedAllergens] = useState<Allergen[]>([]);

  // Follow profile switches for the default city filter
  useEffect(() => {
    if (user?.city) {
      setCity(user.city);
    }
  }, [user?.id, user?.city]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    api
      .searchRestaurants(token, {
        q: query.trim() || undefined,
        city: city || undefined,
        cuisine: cuisine || undefined,
        open_only: openOnly || undefined,
        veg_only: vegOnly || undefined,
        jain_only: jainOnly || undefined,
        exclude_allergens: excludedAllergens.length > 0 ? excludedAllergens : undefined,
        max_spice: maxSpice,
        limit: 48,
      })
      .then((res) => {
        if (!cancelled) {
          setRestaurants(res.restaurants);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load restaurants.');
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
  }, [token, query, city, cuisine, openOnly, vegOnly, jainOnly, maxSpice, excludedAllergens]);

  const toggleAllergen = (item: Allergen) => {
    setExcludedAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  };

  const resetFilters = () => {
    setQuery('');
    setCity(user?.city ?? '');
    setCuisine('');
    setVegOnly(false);
    setJainOnly(false);
    setOpenOnly(false);
    setMaxSpice(undefined);
    setExcludedAllergens([]);
  };

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8">
      {/* Editorial Header */}
      <div className="border-b border-rule pb-6">
        <h1 className="text-[30px] font-semibold tracking-[-0.02em] text-ink sm:text-[34px]">
          Browse Restaurants
        </h1>
        <p className="mt-1.5 max-w-2xl text-[14.5px] text-muted">
          120 curated kitchens across 6 Indian cities with live allergen filtering and profile-aware safe dish counts.
        </p>
      </div>

      {/* Filter Bar */}
      <section aria-label="Restaurant filters" className="mt-6 space-y-4">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="relative md:col-span-5">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurant or cuisine..."
              className="w-full rounded-md border border-rule bg-surface py-2 pr-3 pl-9 text-[13.5px] text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            aria-label="Filter by city"
            className="rounded-md border border-rule bg-surface px-3 py-2 text-[13.5px] text-ink focus:border-accent focus:outline-none md:col-span-2"
          >
            <option value="">All cities</option>
            {CITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={cuisine}
            onChange={(e) => setCuisine(e.target.value)}
            aria-label="Filter by cuisine"
            className="rounded-md border border-rule bg-surface px-3 py-2 text-[13.5px] text-ink focus:border-accent focus:outline-none md:col-span-3"
          >
            <option value="">All cuisines</option>
            {CUISINES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={maxSpice === undefined ? '' : String(maxSpice)}
            onChange={(e) =>
              setMaxSpice(e.target.value === '' ? undefined : Number(e.target.value))
            }
            aria-label="Maximum spice level"
            className="rounded-md border border-rule bg-surface px-3 py-2 text-[13.5px] text-ink focus:border-accent focus:outline-none md:col-span-2"
          >
            <option value="">Any spice</option>
            {[0, 1, 2, 3, 4, 5].map((lvl) => (
              <option key={lvl} value={lvl}>
                Max spice {lvl}/5
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-rule pb-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-ink">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={openOnly}
                onChange={(e) => setOpenOnly(e.target.checked)}
                className="accent-accent"
              />
              <span>Open only</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={vegOnly}
                onChange={(e) => setVegOnly(e.target.checked)}
                className="accent-accent"
              />
              <span>Veg dishes</span>
            </label>
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={jainOnly}
                onChange={(e) => setJainOnly(e.target.checked)}
                className="accent-accent"
              />
              <span>Jain-friendly</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[12px]">
            <span className="text-muted">Extra allergen exclusions:</span>
            {ALLERGENS.map((item) => {
              const active = excludedAllergens.includes(item);
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => toggleAllergen(item)}
                  className={`transition-colors ${
                    active
                      ? 'font-semibold text-accent underline underline-offset-4'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  {formatAllergenLabel(item)}
                </button>
              );
            })}
            <button
              type="button"
              onClick={resetFilters}
              className="ml-2 inline-flex items-center gap-1 text-muted hover:text-ink"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>
        </div>
      </section>

      {/* Results Count */}
      <div className="mt-5 flex items-center justify-between text-[13px] text-muted">
        <span>
          {loading
            ? 'Loading restaurants…'
            : `${restaurants.length} restaurant${restaurants.length === 1 ? '' : 's'} shown`}
          {city ? ` in ${city}` : ''}
        </span>
        {user && user.allergens.length > 0 && (
          <span>
            Profile automatically avoids {user.allergens.map(formatAllergenLabel).join(', ')}
          </span>
        )}
      </div>

      {/* Grid */}
      {error ? (
        <div className="mt-6 rounded-md border border-danger/30 bg-danger/5 p-5 text-sm text-danger">
          {error}
        </div>
      ) : loading ? (
        <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="overflow-hidden rounded-lg border border-rule bg-surface"
            >
              <div className="aspect-[4/3] animate-pulse bg-surface-subtle" />
              <div className="space-y-2.5 p-4">
                <div className="h-5 w-2/3 animate-pulse rounded bg-surface-subtle" />
                <div className="h-3.5 w-1/2 animate-pulse rounded bg-surface-subtle" />
                <div className="h-3.5 w-5/6 animate-pulse rounded bg-surface-subtle" />
              </div>
            </div>
          ))}
        </div>
      ) : restaurants.length === 0 ? (
        <div className="mt-12 rounded-lg border border-rule bg-surface px-6 py-14 text-center">
          <h2 className="font-display text-xl font-medium text-ink">
            No matching restaurants
          </h2>
          <p className="mt-1.5 text-[13.5px] text-muted">
            Try widening your city, cuisine, or spice filters.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-4 rounded-md border border-rule bg-canvas px-4 py-2 text-[13px] font-medium text-ink hover:border-ink/30"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {restaurants.map((rest) => {
            const imgSrc = getCuisineImage(rest.cuisine);
            const palette = getCuisinePalette(rest.cuisine);
            return (
              <button
                key={rest.id}
                type="button"
                onClick={() => onSelectRestaurant(rest.id)}
                className="group flex h-full flex-col overflow-hidden rounded-lg border border-rule bg-surface text-left transition-colors hover:border-ink/30"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-surface-subtle">
                  {imgSrc ? (
                    <img
                      src={imgSrc}
                      alt={`${rest.cuisine} dishes`}
                      referrerPolicy="no-referrer"
                      className={`h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] ${
                        !rest.is_open ? 'grayscale-[45%] opacity-75' : ''
                      }`}
                    />
                  ) : (
                    <div
                      className="flex h-full w-full flex-col justify-between p-6"
                      style={{ backgroundColor: palette.bg, color: palette.fg }}
                    >
                      <span className="font-mono-tabular text-[11px] uppercase tracking-[0.12em] opacity-75">
                        {rest.id} · {rest.city}
                      </span>
                      <div>
                        <p className="font-display text-3xl font-medium tracking-[-0.02em]">
                          {rest.cuisine}
                        </p>
                        <p className="mt-1 text-[13px] opacity-80">{palette.label}</p>
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-display text-[19px] font-semibold leading-snug text-ink group-hover:text-accent">
                      {rest.name}
                    </h2>
                    <span className="font-mono-tabular mt-0.5 inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-ink">
                      <Star className="h-3.5 w-3.5 fill-accent text-accent" />
                      {rest.rating.toFixed(1)}
                    </span>
                  </div>

                  <p className="mt-1 text-[12.5px] text-muted">
                    {rest.cuisine} · {rest.city} ·{' '}
                    <span className="font-mono-tabular">
                      {formatPriceBand(rest.price_band)}
                    </span>
                    {!rest.is_open && (
                      <span className="font-medium text-danger"> · Closed</span>
                    )}
                  </p>

                  <div className="mt-auto flex items-center justify-between border-t border-rule pt-3 text-[12px] text-muted">
                    <span className="font-mono-tabular inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {rest.min_eta_minutes !== null ? `~${rest.min_eta_minutes} min` : '—'}
                    </span>
                    <span>
                      <span className="font-mono-tabular font-medium text-ink">
                        {rest.safe_dish_count}
                      </span>{' '}
                      safe dish{rest.safe_dish_count === 1 ? '' : 'es'}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </main>
  );
};
