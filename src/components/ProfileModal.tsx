import React, { useEffect, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import {
  ALLERGENS,
  DIET_TYPES,
  type Allergen,
  type DietType,
  type PublicUserProfile,
  type UserProfile,
} from '../../shared/types.ts';
import {
  formatAllergenLabel,
  formatDietLabel,
  formatInr,
  formatSpiceLevel,
} from '../lib/format.ts';

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  profiles: PublicUserProfile[];
  activeUser: UserProfile | null;
  switchingProfileId: string | null;
  onSwitchProfile: (profileId: string) => Promise<void>;
  onUpdateProfile: (patch: {
    address?: string;
    diet?: DietType;
    allergens?: Allergen[];
    budget_default?: number | null;
    spice_max?: number;
  }) => Promise<void>;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  open,
  onClose,
  profiles,
  activeUser,
  switchingProfileId,
  onSwitchProfile,
  onUpdateProfile,
}) => {
  const [address, setAddress] = useState('');
  const [diet, setDiet] = useState<DietType>('veg');
  const [allergens, setAllergens] = useState<Allergen[]>([]);
  const [budget, setBudget] = useState('');
  const [spiceMax, setSpiceMax] = useState(3);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (open && activeUser) {
      setAddress(activeUser.address);
      setDiet(activeUser.diet);
      setAllergens([...activeUser.allergens]);
      setBudget(activeUser.budget_default !== null ? String(activeUser.budget_default) : '');
      setSpiceMax(activeUser.spice_max);
      setSaveMessage(null);
      setSaveError(null);
    }
  }, [open, activeUser]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const toggleAllergen = (item: Allergen) => {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setSaveMessage(null);

    const trimmedAddress = address.trim();
    if (trimmedAddress.length < 5) {
      setSaveError('Please enter a delivery address of at least 5 characters.');
      return;
    }

    let budgetValue: number | null = null;
    if (budget.trim() !== '') {
      const parsed = Number(budget);
      if (!Number.isFinite(parsed) || parsed < 50 || parsed > 20000) {
        setSaveError('Budget must be between ₹50 and ₹20,000, or left blank.');
        return;
      }
      budgetValue = Math.round(parsed);
    }

    setSaving(true);
    try {
      await onUpdateProfile({
        address: trimmedAddress,
        diet,
        allergens,
        budget_default: budgetValue,
        spice_max: spiceMax,
      });
      setSaveMessage('Profile preferences saved.');
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      onClick={onClose}
    >
      <div
        className="editorial-scroll max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg border border-rule bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-rule bg-surface px-6 py-4">
          <div>
            <h2 id="profile-modal-title" className="text-xl font-semibold text-ink">
              Dining Profile & Safety Rules
            </h2>
            <p className="mt-0.5 text-[13px] text-muted">
              Switch demo profiles or refine the active user’s diet, allergens, and delivery address.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-md border border-rule text-muted transition-colors hover:text-ink"
            aria-label="Close profile dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-6 p-6 md:grid-cols-12">
          {/* Switcher List */}
          <div className="md:col-span-5">
            <h3 className="font-sans text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">
              Demo Profiles
            </h3>
            <div className="mt-3 space-y-2">
              {profiles.map((profile) => {
                const isActive = activeUser?.id === profile.id;
                const isSwitching = switchingProfileId === profile.id;
                return (
                  <button
                    key={profile.id}
                    type="button"
                    disabled={switchingProfileId !== null}
                    onClick={() => onSwitchProfile(profile.id)}
                    className={`w-full rounded-md border px-3 py-2.5 text-left transition-colors ${
                      isActive
                        ? 'border-accent bg-accent-soft/60'
                        : 'border-rule bg-canvas/50 hover:border-ink/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13.5px] font-semibold text-ink">
                        {profile.name}
                      </span>
                      {isSwitching ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                      ) : isActive ? (
                        <Check className="h-3.5 w-3.5 text-accent" />
                      ) : null}
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted">
                      {profile.city} · {formatDietLabel(profile.diet)}
                      {profile.budget_default ? ` · ${formatInr(profile.budget_default)}` : ''}
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      {profile.allergens.length > 0
                        ? `Avoids: ${profile.allergens.map(formatAllergenLabel).join(', ')}`
                        : 'No allergen restrictions'}
                    </p>
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
              Switching mints a fresh in-memory Bearer token and isolates cart, orders, and chat history to that profile.
            </p>
          </div>

          {/* Active Profile Preferences Editor */}
          <form onSubmit={handleSave} className="space-y-4 md:col-span-7">
            <h3 className="font-sans text-[11px] font-semibold uppercase tracking-[0.07em] text-muted">
              Edit Active Profile {activeUser ? `(${activeUser.city})` : ''}
            </h3>

            <div>
              <label
                htmlFor="profile-address"
                className="block text-[12.5px] font-medium text-ink"
              >
                Delivery address
              </label>
              <textarea
                id="profile-address"
                rows={2}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="mt-1.5 w-full rounded-md border border-rule bg-surface px-3 py-2 text-[13.5px] text-ink focus:border-accent focus:outline-none"
                placeholder="Street, apartment, landmark"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="profile-diet"
                  className="block text-[12.5px] font-medium text-ink"
                >
                  Dietary rule
                </label>
                <select
                  id="profile-diet"
                  value={diet}
                  onChange={(e) => setDiet(e.target.value as DietType)}
                  className="mt-1.5 w-full rounded-md border border-rule bg-surface px-3 py-2 text-[13.5px] text-ink focus:border-accent focus:outline-none"
                >
                  {DIET_TYPES.map((d) => (
                    <option key={d} value={d}>
                      {formatDietLabel(d)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="profile-budget"
                  className="block text-[12.5px] font-medium text-ink"
                >
                  Default meal budget (₹)
                </label>
                <input
                  id="profile-budget"
                  type="number"
                  min={50}
                  max={20000}
                  step={10}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  placeholder="Optional"
                  className="font-mono-tabular mt-1.5 w-full rounded-md border border-rule bg-surface px-3 py-2 text-[13.5px] text-ink focus:border-accent focus:outline-none"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="profile-spice"
                  className="text-[12.5px] font-medium text-ink"
                >
                  Max preferred spice
                </label>
                <span className="font-mono-tabular text-[12px] text-muted">
                  {formatSpiceLevel(spiceMax)}
                </span>
              </div>
              <input
                id="profile-spice"
                type="range"
                min={0}
                max={5}
                step={1}
                value={spiceMax}
                onChange={(e) => setSpiceMax(Number(e.target.value))}
                className="mt-2 w-full accent-accent"
              />
            </div>

            <div>
              <span className="block text-[12.5px] font-medium text-ink">
                Allergens to strictly block
              </span>
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {ALLERGENS.map((item) => {
                  const checked = allergens.includes(item);
                  return (
                    <label
                      key={item}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-[12.5px] transition-colors ${
                        checked
                          ? 'border-danger/50 bg-danger/5 font-medium text-ink'
                          : 'border-rule bg-canvas/40 text-muted hover:text-ink'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleAllergen(item)}
                        className="accent-danger"
                      />
                      <span>{formatAllergenLabel(item)}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            {saveError && (
              <p className="rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-[12.5px] text-danger">
                {saveError}
              </p>
            )}
            {saveMessage && (
              <p className="rounded-md border border-ok/30 bg-ok/5 px-3 py-2 text-[12.5px] text-ok">
                {saveMessage}
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 border-t border-rule pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-rule bg-surface px-4 py-2 text-[13px] font-medium text-ink transition-colors hover:bg-surface-subtle"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={saving || !activeUser}
                className="flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Preferences
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
