import React, { useState } from 'react';
import { Menu, ShoppingBag, User, X } from 'lucide-react';
import type { UserProfile } from '../../shared/types.ts';
import { formatInr } from '../lib/format.ts';

export type AppView = 'assistant' | 'browse' | 'orders' | 'mcp';

interface TopNavProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  user: UserProfile | null;
  cartCount: number;
  cartTotal: number;
  onOpenProfile: () => void;
  onOpenMobileCart: () => void;
}

const NAV_ITEMS: Array<{ id: AppView; label: string }> = [
  { id: 'assistant', label: 'Assistant' },
  { id: 'browse', label: 'Browse' },
  { id: 'orders', label: 'Orders' },
  { id: 'mcp', label: 'MCP Connect' },
];

export const TopNav: React.FC<TopNavProps> = ({
  activeView,
  onSelectView,
  user,
  cartCount,
  cartTotal,
  onOpenProfile,
  onOpenMobileCart,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleSelect = (view: AppView) => {
    onSelectView(view);
    setMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-30 border-b border-rule bg-canvas/95 backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        {/* Left: Editorial Wordmark */}
        <button
          type="button"
          onClick={() => handleSelect('assistant')}
          className="group flex shrink-0 items-baseline gap-2 whitespace-nowrap text-left"
        >
          <span className="font-display text-[21px] font-semibold tracking-[-0.02em] text-ink">
            Twiggy <span className="text-accent">Genie</span>
          </span>
          <span className="hidden text-xs font-medium text-muted sm:inline">
            MCP Dining
          </span>
        </button>

        {/* Center: Primary Navigation */}
        <nav
          aria-label="Primary navigation"
          className="hidden h-full items-center gap-7 md:flex"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative flex h-full shrink-0 items-center whitespace-nowrap text-[13.5px] font-medium transition-colors ${
                  isActive ? 'text-ink' : 'text-muted hover:text-ink'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute right-0 bottom-0 left-0 h-[2px] bg-accent"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Active Profile + Mobile Cart + Menu */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onOpenProfile}
            className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-md border border-rule bg-surface px-2.5 py-1.5 text-left transition-colors hover:border-ink/30"
            aria-label="Switch or edit dining profile"
          >
            <User className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="max-w-[110px] truncate text-[13px] font-medium text-ink sm:max-w-[150px]">
              {user ? user.name.split(' ')[0] : 'Profile'}
            </span>
            {user && (
              <span className="hidden text-[12px] text-muted lg:inline">
                · {user.city}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenMobileCart}
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-rule bg-surface px-2.5 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink/30 lg:hidden"
            aria-label="Open cart"
          >
            <ShoppingBag className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span className="font-mono-tabular text-[12px]">
              {cartCount > 0 ? `${cartCount} · ${formatInr(cartTotal)}` : '0'}
            </span>
          </button>

          {activeView !== 'assistant' && (
            <button
              type="button"
              onClick={onOpenMobileCart}
              className="hidden shrink-0 items-center gap-2 whitespace-nowrap rounded-md border border-rule bg-surface px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink/30 lg:flex"
              aria-label="Open cart drawer"
            >
              <ShoppingBag className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span>Cart</span>
              {cartCount > 0 && (
                <span className="font-mono-tabular text-[12px] text-muted">
                  · {cartCount} · {formatInr(cartTotal)}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-rule bg-surface text-ink md:hidden"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Nav Panel */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile navigation"
          className="border-t border-rule bg-surface px-4 py-2 md:hidden"
        >
          <div className="flex flex-col">
            {NAV_ITEMS.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  className={`flex items-center justify-between border-b border-rule/70 py-2.5 text-left text-sm font-medium last:border-b-0 ${
                    isActive ? 'text-accent' : 'text-ink'
                  }`}
                >
                  <span>{item.label}</span>
                  {isActive && <span className="text-xs text-accent">Active</span>}
                </button>
              );
            })}
          </div>
        </nav>
      )}
    </header>
  );
};
