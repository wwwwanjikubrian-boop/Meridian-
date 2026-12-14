import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cloud,
  Database,
  Lock,
  LogOut,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { FIREBASE_QUOTA_UPGRADE_URL } from '../firebase';
import { ExperienceLevel, ROLE_LABELS } from '../types/account';
import { DisplayCurrency } from '../types/trading';

interface AccountAuthModalProps {
  currentCurrency: DisplayCurrency;
  onApplyCurrency: (currency: DisplayCurrency) => void;
  onClose: () => void;
  onOpenHub: (tab: 'cell' | 'roadmap' | 'account' | 'permissions') => void;
}

const TIMEZONE_OPTIONS = [
  { value: 'Africa/Nairobi', label: 'East Africa Time (Africa/Nairobi, UTC+3)' },
  { value: 'UTC', label: 'Coordinated Universal Time (UTC+0)' },
  { value: 'Europe/London', label: 'London (Europe/London)' },
  { value: 'America/New_York', label: 'New York (America/New_York)' },
  { value: 'Asia/Dubai', label: 'Dubai (Asia/Dubai, UTC+4)' },
  { value: 'Asia/Singapore', label: 'Singapore (Asia/Singapore, UTC+8)' },
];

const EXPERIENCE_OPTIONS: Array<{ value: ExperienceLevel; label: string }> = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced', label: 'Advanced' },
  { value: 'institutional', label: 'Institutional / Desk' },
];

const GoogleMark: React.FC = () => (
  <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
    <path
      fill="#EA4335"
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"
    />
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.55-.19-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.64l3.73 2.9c2.18-2.01 3.69-4.98 3.69-8.78Z"
    />
    <path
      fill="#FBBC05"
      d="M5.84 14.09a7.12 7.12 0 0 1 0-4.18L2.18 7.07a11.01 11.01 0 0 0 0 9.86l3.66-2.84Z"
    />
    <path
      fill="#34A853"
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.73-2.9c-1.03.69-2.35 1.1-3.55 1.1-2.86 0-5.29-1.93-6.16-4.53L2.18 16.93C3.99 20.53 7.7 23 12 23Z"
    />
  </svg>
);

export const AccountAuthModal: React.FC<AccountAuthModalProps> = ({
  currentCurrency,
  onApplyCurrency,
  onClose,
  onOpenHub,
}) => {
  const auth = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [preferredCurrency, setPreferredCurrency] = useState<DisplayCurrency>(currentCurrency);
  const [syncAppCurrency, setSyncAppCurrency] = useState(true);
  const [timezone, setTimezone] = useState('Africa/Nairobi');
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>('intermediate');
  const [country, setCountry] = useState('Kenya');
  const [phone, setPhone] = useState('');
  const [mpesaAlias, setMpesaAlias] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (auth.profile) {
      setDisplayName(auth.profile.displayName);
      setPreferredCurrency(auth.profile.preferredCurrency);
      setTimezone(auth.profile.timezone || 'Africa/Nairobi');
      setExperienceLevel(auth.profile.experienceLevel);
    }
    if (auth.privateInfo) {
      setCountry(auth.privateInfo.country || 'Kenya');
      setPhone(auth.privateInfo.phone ?? '');
      setMpesaAlias(auth.privateInfo.mpesaAlias ?? '');
    }
  }, [auth.profile, auth.privateInfo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedNotice(null);
    const ok = await auth.saveAccountSettings({
      displayName,
      preferredCurrency,
      timezone,
      experienceLevel,
      country,
      phone,
      mpesaAlias,
      markOnboardingComplete: true,
    });
    if (ok) {
      if (syncAppCurrency) {
        onApplyCurrency(preferredCurrency);
      }
      setSavedNotice('Account profile and private contact settings saved to Cloud Firestore.');
    }
  };

  const roleMeta = auth.profile ? ROLE_LABELS[auth.profile.role] : null;
  const safePhoto =
    auth.profile?.photoUrl && auth.profile.photoUrl.startsWith('https://')
      ? auth.profile.photoUrl
      : undefined;
  const initials = (auth.profile?.displayName || auth.user?.email || 'TR')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Trader Account & Authentication"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
    >
      <div className="absolute inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-white/[0.1] bg-[#0B0E13] shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-[#F8FAFC] tracking-tight">
              {auth.user
                ? auth.isNewRegistration
                  ? 'Complete Trader Registration'
                  : 'Account & Cloud Profile'
                : 'Register or Sign In'}
            </h2>
            <p className="text-xs text-[#848E9C] mt-0.5">
              {auth.user
                ? 'Firebase Authentication · Split PII & RBAC storage active'
                : 'Sync your trades, journal, watchlists, and roadmap across devices'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account modal"
            className="p-1.5 rounded-md text-[#848E9C] hover:text-[#F8FAFC] hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Error / Quota Banner */}
          {auth.authError && (
            <div className="rounded-lg border border-[#F6465D]/40 bg-[#1B0B10] px-3.5 py-2.5 text-xs text-[#FECDD3] space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#F6465D] shrink-0 mt-0.5" />
                  <span>{auth.authError}</span>
                </div>
                <button
                  type="button"
                  onClick={auth.clearAuthError}
                  className="text-[#FDA4AF] hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {auth.quotaExceeded && (
                <div className="pl-6 text-[11px] text-[#FDA4AF]">
                  Free-tier daily Firestore quota resets at midnight Pacific.{' '}
                  <a
                    href={FIREBASE_QUOTA_UPGRADE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline font-semibold text-[#F8FAFC] hover:text-[#F0B90B]"
                  >
                    Upgrade Firebase plan →
                  </a>
                </div>
              )}
            </div>
          )}

          {savedNotice && (
            <div className="rounded-lg border border-[#0ECB81]/40 bg-[#0A1D15] px-3.5 py-2.5 text-xs text-[#D1FAE5] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#0ECB81] shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}

          {!auth.user ? (
            /* Signed-out Registration / Login View */
            <div className="space-y-4">
              <button
                type="button"
                disabled={auth.isSigningIn}
                onClick={() => void auth.signInWithGoogle()}
                className="w-full flex items-center justify-center gap-2.5 px-4 py-3 rounded-lg bg-[#F8FAFC] hover:bg-[#E2E8F0] disabled:opacity-60 text-[#06070A] text-sm font-semibold transition-colors cursor-pointer"
              >
                <GoogleMark />
                <span>
                  {auth.isSigningIn ? 'Opening Google Sign-In…' : 'Continue with Google'}
                </span>
              </button>

              <p className="text-[11px] text-[#848E9C] text-center">
                New accounts are registered automatically on first Google sign-in with verified email and default Trader RBAC permissions.
              </p>

              <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] divide-y divide-white/[0.06]">
                <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                  <Database className="w-4 h-4 text-[#0ECB81] shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <div className="font-medium text-[#EAECEF]">Cloud Firestore Persistence</div>
                    <div className="text-[#848E9C] text-[11px]">
                      Save trades, journal entries, watchlists, and 6-phase roadmap notes under your UID.
                    </div>
                  </div>
                </div>
                <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <div className="font-medium text-[#EAECEF]">Isolated Private PII Storage</div>
                    <div className="text-[#848E9C] text-[11px]">
                      Email, phone, and M-Pesa alias live in a dedicated owner-only subcollection.
                    </div>
                  </div>
                </div>
                <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-[#A78BFA] shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <div className="font-medium text-[#EAECEF]">Role-Based Access & Audit Trail</div>
                    <div className="text-[#848E9C] text-[11px]">
                      4-tier RBAC guardrails, leverage caps, and strictly append-only security logs.
                    </div>
                  </div>
                </div>
                <div className="px-3.5 py-2.5 flex items-start gap-2.5">
                  <Cloud className="w-4 h-4 text-[#F0B90B] shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <div className="font-medium text-[#EAECEF]">Non-Blocking Guest Demo Mode</div>
                    <div className="text-[#848E9C] text-[11px]">
                      You can keep browsing and testing locally anytime without creating an account.
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenHub('cell');
                  }}
                  className="text-xs font-mono text-[#848E9C] hover:text-[#EAECEF] cursor-pointer"
                >
                  Inspect Phase 1 Cell →
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-lg border border-white/[0.09] text-xs text-[#CBD5E1] hover:bg-white/[0.05] cursor-pointer"
                >
                  Continue as Guest
                </button>
              </div>
            </div>
          ) : (
            /* Signed-in Profile & Registration Form */
            <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
              {/* Identity Header Strip */}
              <div className="rounded-lg border border-white/[0.07] bg-[#080A0F] p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {safePhoto ? (
                    <img
                      src={safePhoto}
                      alt={auth.profile?.displayName || 'Trader avatar'}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-md object-cover border border-white/[0.12] shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-md border border-[#F0B90B]/35 bg-[#F0B90B]/12 text-[#F0B90B] font-mono text-xs font-bold flex items-center justify-center shrink-0">
                      {initials}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#F8FAFC] truncate flex items-center gap-1.5">
                      <span className="truncate">{auth.profile?.displayName || 'Loading…'}</span>
                      {auth.user.emailVerified && (
                        <UserCheck className="w-3.5 h-3.5 text-[#0ECB81] shrink-0" />
                      )}
                    </div>
                    <div className="text-[11px] font-mono text-[#848E9C] truncate">
                      {auth.privateInfo?.email || auth.user.email}
                    </div>
                  </div>
                </div>
                {roleMeta && (
                  <span
                    className={`px-2 py-0.5 rounded-sm border font-mono text-[10px] font-semibold uppercase tracking-wide shrink-0 ${roleMeta.badgeClass}`}
                  >
                    {auth.profile?.role}
                  </span>
                )}
              </div>

              {/* Public Profile Fields */}
              <div className="space-y-3">
                <div className="text-[11px] font-mono uppercase tracking-wider text-[#6E7785]">
                  Workspace Profile
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#9DA7B5]">Display Name</span>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Your trader name"
                      className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#9DA7B5]">Preferred Currency</span>
                    <select
                      value={preferredCurrency}
                      onChange={(e) => setPreferredCurrency(e.target.value as DisplayCurrency)}
                      className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
                    >
                      <option value="KES">KSh (KES)</option>
                      <option value="USDT">USDT</option>
                      <option value="USD">USD ($)</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#9DA7B5]">Timezone</span>
                    <select
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
                    >
                      {TIMEZONE_OPTIONS.map((tz) => (
                        <option key={tz.value} value={tz.value}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#9DA7B5]">Experience Level</span>
                    <select
                      value={experienceLevel}
                      onChange={(e) => setExperienceLevel(e.target.value as ExperienceLevel)}
                      className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#F0B90B]/60"
                    >
                      {EXPERIENCE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="flex items-center gap-2 text-xs text-[#9DA7B5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncAppCurrency}
                    onChange={(e) => setSyncAppCurrency(e.target.checked)}
                    className="accent-[#F0B90B]"
                  />
                  <span>Also switch active dashboard currency to {preferredCurrency}</span>
                </label>
              </div>

              {/* Isolated Private PII Fields */}
              <div className="space-y-3 pt-2 border-t border-white/[0.07]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-[#6E7785] flex items-center gap-1.5">
                    <Lock className="w-3 h-3 text-[#38BDF8]" />
                    Private Contact (Owner-Only Storage)
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#9DA7B5]">Country</span>
                    <input
                      type="text"
                      maxLength={64}
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      placeholder="Kenya"
                      className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]/60"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#9DA7B5]">Phone (Optional)</span>
                    <input
                      type="tel"
                      maxLength={32}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+254 7XX XXX"
                      className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]/60"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#9DA7B5]">M-Pesa Alias</span>
                    <input
                      type="text"
                      maxLength={64}
                      value={mpesaAlias}
                      onChange={(e) => setMpesaAlias(e.target.value)}
                      placeholder="Optional handle"
                      className="w-full px-3 py-2 rounded-lg border border-white/[0.1] bg-[#06070A] text-xs text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]/60"
                    />
                  </label>
                </div>
              </div>

              {/* Actions */}
              <div className="pt-2 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void auth.signOutUser().then(onClose)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.09] text-xs text-[#F6465D] hover:bg-[#F6465D]/10 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenHub('permissions');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-white/[0.09] text-xs text-[#CBD5E1] hover:bg-white/[0.05] cursor-pointer"
                  >
                    <span>Permissions</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                  <button
                    type="submit"
                    disabled={auth.isSyncing}
                    className="px-4 py-2 rounded-lg bg-[#0ECB81] hover:bg-[#14E090] disabled:opacity-60 text-[#06070A] text-xs font-semibold cursor-pointer"
                  >
                    {auth.isSyncing
                      ? 'Saving…'
                      : auth.isNewRegistration
                        ? 'Complete Registration'
                        : 'Save Profile'}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
