import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, LogOut, Trash2, UserCircle2, Users, X } from 'lucide-react';
import { useAuth } from './AuthGate';
import { AuthRequestError, authApi, type AuthUserInfo, type RegistrationInfo } from './authClient';

type Lang = 'tr' | 'en' | string;

const L = (lang: Lang, tr: string, en: string) => (lang === 'en' ? en : tr);

/** Header button: who is signed in, sign out, change password, and (admins) accounts. */
export function AccountMenu({ lang }: { lang: Lang }) {
  const { user, authEnabled, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<'password' | 'accounts' | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  if (!authEnabled || !user) return null;

  const item =
    'w-full flex items-center gap-2 px-3 py-2 text-xs text-cc-text hover:bg-cc-subtle text-left';

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={user.username}
        className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors ${
          open ? 'bg-cc-accent-soft text-cc-accent-ink' : 'hover:bg-cc-subtle text-cc-text'
        }`}
      >
        <UserCircle2 className="w-4 h-4" />
        <span className="hidden lg:inline max-w-[96px] truncate">{user.username}</span>
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 w-52 rounded-lg border border-cc-border bg-cc-surface shadow-lg py-1 z-[60]">
          <div className="px-3 py-2 border-b border-cc-border">
            <div className="text-xs font-semibold text-cc-text truncate">{user.username}</div>
            <div className="text-[11px] text-cc-muted">
              {user.role === 'admin' ? L(lang, 'Yönetici', 'Admin') : L(lang, 'Kullanıcı', 'User')}
            </div>
          </div>
          {user.role === 'admin' && (
            <button
              type="button"
              className={item}
              onClick={() => {
                setPanel('accounts');
                setOpen(false);
              }}
            >
              <Users className="w-3.5 h-3.5" /> {L(lang, 'Hesaplar ve davetler', 'Accounts & invites')}
            </button>
          )}
          <button
            type="button"
            className={item}
            onClick={() => {
              setPanel('password');
              setOpen(false);
            }}
          >
            <KeyRound className="w-3.5 h-3.5" /> {L(lang, 'Şifre değiştir', 'Change password')}
          </button>
          <button type="button" className={`${item} text-cc-danger`} onClick={() => void logout()}>
            <LogOut className="w-3.5 h-3.5" /> {L(lang, 'Çıkış yap', 'Sign out')}
          </button>
        </div>
      )}
      {panel === 'password' && <PasswordDialog lang={lang} onClose={() => setPanel(null)} />}
      {panel === 'accounts' && <AccountsDialog lang={lang} me={user} onClose={() => setPanel(null)} />}
    </div>
  );
}

function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/50 px-4" onMouseDown={onClose}>
      <div
        className="w-full max-w-md rounded-xl border border-cc-border bg-cc-surface shadow-xl"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-cc-border">
          <h2 className="text-sm font-semibold text-cc-text">{title}</h2>
          <button type="button" onClick={onClose} className="p-1 rounded-md text-cc-muted hover:bg-cc-subtle">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

const inputClass =
  'w-full rounded-md border border-cc-border bg-cc-canvas px-3 py-2 text-sm text-cc-text focus:outline-none focus:border-cc-strong';
const primaryButton =
  'px-3 py-1.5 rounded-md bg-cc-cta text-cc-cta-text text-xs font-semibold hover:bg-cc-cta-hover disabled:opacity-60';

function PasswordDialog({ lang, onClose }: { lang: Lang; onClose: () => void }) {
  const { passwordMinLength } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next.length < passwordMinLength) {
      setMessage({ ok: false, text: L(lang, `Yeni şifre en az ${passwordMinLength} karakter olmalı.`, `At least ${passwordMinLength} characters.`) });
      return;
    }
    if (next !== again) {
      setMessage({ ok: false, text: L(lang, 'Yeni şifreler aynı değil.', 'The new passwords differ.') });
      return;
    }
    setBusy(true);
    try {
      await authApi.changePassword(current, next);
      setMessage({
        ok: true,
        text: L(lang, 'Şifre değişti. Diğer cihazlardaki oturumlar kapatıldı.', 'Password changed. Other devices were signed out.'),
      });
      setCurrent('');
      setNext('');
      setAgain('');
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={L(lang, 'Şifre değiştir', 'Change password')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <input className={inputClass} type="password" placeholder={L(lang, 'Mevcut şifre', 'Current password')} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        <input className={inputClass} type="password" placeholder={L(lang, 'Yeni şifre', 'New password')} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
        <input className={inputClass} type="password" placeholder={L(lang, 'Yeni şifre (tekrar)', 'New password again')} value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
        {message && (
          <p className={`text-xs rounded-md px-2.5 py-2 ${message.ok ? 'text-cc-success bg-cc-success-soft' : 'text-cc-danger bg-cc-danger-soft'}`}>
            {message.text}
          </p>
        )}
        <div className="flex justify-end">
          <button type="submit" disabled={busy} className={primaryButton}>
            {L(lang, 'Kaydet', 'Save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function AccountsDialog({ lang, me, onClose }: { lang: Lang; me: AuthUserInfo; onClose: () => void }) {
  const [users, setUsers] = useState<AuthUserInfo[]>([]);
  const [registration, setRegistration] = useState<RegistrationInfo | null>(null);
  const [invite, setInvite] = useState<{ code: string; expiresAt: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const copyInvite = useCallback(async (code: string) => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = code;
        ta.setAttribute('readonly', '');
        ta.className = 'fixed opacity-0 pointer-events-none';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
      copyTimerRef.current = null;
    }, 2000);
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await authApi.listUsers();
      setUsers(data.users);
      setRegistration(data.registration);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      await load();
    } catch (err) {
      setError(err instanceof AuthRequestError ? err.message : String(err));
    }
  }

  const alwaysOpen = registration?.mode === 'open';

  return (
    <Dialog title={L(lang, 'Hesaplar ve davetler', 'Accounts & invites')} onClose={onClose}>
      <div className="space-y-4">
        <section className="space-y-2">
          <label className={`flex items-center justify-between gap-3 text-xs text-cc-text ${alwaysOpen ? 'opacity-60' : ''}`}>
            <span>
              {L(lang, 'Herkes kayıt olabilsin', 'Anyone can sign up')}
              <span className="block text-[11px] text-cc-muted">
                {alwaysOpen
                  ? L(lang, 'Sunucu AUTH_REGISTRATION=open ile açık tutuyor.', 'Kept open by AUTH_REGISTRATION=open.')
                  : L(lang, 'Kapalıyken yalnızca davet koduyla kayıt olunur.', 'When off, sign-up needs an invite code.')}
              </span>
            </span>
            <input
              type="checkbox"
              disabled={alwaysOpen || !registration}
              checked={Boolean(registration?.open)}
              onChange={(e) => void run(() => authApi.setRegistrationOpen(e.target.checked))}
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={primaryButton}
              onClick={() =>
                void run(async () => {
                  setCopied(false);
                  setInvite(await authApi.createInvite());
                })
              }
            >
              {L(lang, 'Davet kodu oluştur', 'Create invite code')}
            </button>
            <span className="text-[11px] text-cc-muted">{L(lang, 'Tek kullanımlık, 7 gün geçerli.', 'Single use, valid 7 days.')}</span>
          </div>
          {invite && (
            <div
              className={`flex items-center gap-2 rounded-md border px-2.5 py-2 transition-colors duration-150 ${
                copied
                  ? 'border-cc-success/50 bg-cc-success-soft/40'
                  : 'border-cc-border bg-cc-subtle'
              }`}
            >
              <code
                onClick={() => void copyInvite(invite.code)}
                title={L(lang, 'Kopyalamak için tıklayın', 'Click to copy')}
                className="flex-1 text-xs font-mono text-cc-text break-all cursor-pointer select-all"
              >
                {invite.code}
              </code>
              <button
                type="button"
                aria-label={copied ? L(lang, 'Kopyalandı', 'Copied') : L(lang, 'Kopyala', 'Copy')}
                title={copied ? L(lang, 'Kopyalandı', 'Copied') : L(lang, 'Kopyala', 'Copy')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium border transition-all duration-150 active:scale-95 cursor-pointer shrink-0 ${
                  copied
                    ? 'border-cc-success/40 bg-cc-success-soft text-cc-success'
                    : 'border-transparent text-cc-muted hover:text-cc-text hover:bg-cc-hover'
                }`}
                onClick={() => void copyInvite(invite.code)}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>{L(lang, 'Kopyalandı', 'Copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{L(lang, 'Kopyala', 'Copy')}</span>
                  </>
                )}
              </button>
            </div>
          )}
          {invite && (
            <p className="text-[11px] text-cc-muted">
              {L(lang, 'Bu kod bir daha gösterilmez; şimdi kopyalayıp iletin.', 'This code is shown only once.')}
            </p>
          )}
        </section>

        <section>
          <h3 className="text-xs font-semibold text-cc-secondary mb-1.5">{L(lang, 'Kullanıcılar', 'Users')}</h3>
          <ul className="divide-y divide-cc-border border border-cc-border rounded-md max-h-56 overflow-auto">
            {users.map((u) => (
              <li key={u.id} className="flex items-center justify-between px-2.5 py-1.5 text-xs">
                <span className="text-cc-text truncate">
                  {u.username}
                  {u.role === 'admin' && <span className="ml-1.5 text-[10px] text-cc-accent-ink">{L(lang, 'yönetici', 'admin')}</span>}
                </span>
                {u.id !== me.id && (
                  <button
                    type="button"
                    title={L(lang, 'Sil', 'Delete')}
                    className="p-1 rounded-md text-cc-muted hover:text-cc-danger hover:bg-cc-danger-soft"
                    onClick={() => {
                      if (window.confirm(L(lang, `${u.username} silinsin mi? Bu geri alınamaz.`, `Delete ${u.username}? This cannot be undone.`))) {
                        void run(() => authApi.deleteUser(u.id));
                      }
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>

        {error && <p className="text-xs text-cc-danger bg-cc-danger-soft rounded-md px-2.5 py-2">{error}</p>}
      </div>
    </Dialog>
  );
}
