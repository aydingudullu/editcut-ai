import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Loader2, LogIn, Scissors, UserPlus } from 'lucide-react';
import {
  AUTH_REQUIRED_EVENT,
  AuthRequestError,
  authApi,
  installAuthInterceptor,
  type AuthMe,
  type AuthUserInfo,
} from './authClient';

interface AuthContextValue {
  user: AuthUserInfo | null;
  authEnabled: boolean;
  passwordMinLength: number;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  authEnabled: false,
  passwordMinLength: 10,
  logout: async () => {},
  refresh: async () => {},
});

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

type GateState =
  | { kind: 'loading' }
  | { kind: 'unreachable'; message: string }
  | { kind: 'ready'; me: AuthMe };

/**
 * Shows the ClipCut login / sign-up screen until the server reports a session, then
 * renders the studio. If the session ends later, the login form appears over the
 * studio (which stays mounted, so nothing in progress is lost).
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>({ kind: 'loading' });
  // Once the studio has been shown it stays mounted for the rest of the page's life.
  const [studioMounted, setStudioMounted] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const me = await authApi.me();
      setState({ kind: 'ready', me });
      if (me.authenticated) setStudioMounted(true);
    } catch (err) {
      setState({
        kind: 'unreachable',
        message: err instanceof Error ? err.message : 'Sunucuya ulaşılamadı.',
      });
    }
  }, []);

  useEffect(() => {
    installAuthInterceptor();
    void refresh();
    const onAuthRequired = () => void refresh();
    window.addEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
    return () => window.removeEventListener(AUTH_REQUIRED_EVENT, onAuthRequired);
  }, [refresh]);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      // A full reload clears everything the previous user had open.
      window.location.reload();
    }
  }, []);

  if (state.kind === 'loading' && !studioMounted) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-cc-canvas text-cc-muted">
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  if (state.kind === 'unreachable' && !studioMounted) {
    return (
      <AuthShell>
        <p className="text-sm text-cc-text">Sunucuya ulaşılamadı.</p>
        <p className="text-xs text-cc-muted mt-1">{state.message}</p>
        <button
          type="button"
          onClick={() => {
            setState({ kind: 'loading' });
            void refresh();
          }}
          className="mt-4 w-full py-2 rounded-md bg-cc-cta text-cc-cta-text text-sm font-semibold hover:bg-cc-cta-hover"
        >
          Tekrar dene
        </button>
      </AuthShell>
    );
  }

  const me = state.kind === 'ready' ? state.me : null;
  const signedIn = Boolean(me?.authenticated);
  const contextValue: AuthContextValue = {
    user: me?.user ?? null,
    authEnabled: me?.authEnabled ?? true,
    passwordMinLength: me?.passwordMinLength ?? 10,
    logout,
    refresh,
  };

  return (
    <AuthContext.Provider value={contextValue}>
      {studioMounted && children}
      {me && !signedIn && (
        <div className={studioMounted ? 'fixed inset-0 z-[200] bg-black/60 backdrop-blur-sm' : ''}>
          <AuthShell>
            {studioMounted && (
              <p className="mb-3 text-xs text-cc-warning">
                Oturumunuz sona erdi. Kaldığınız yerden devam etmek için tekrar giriş yapın.
              </p>
            )}
            <AuthForm me={me} onSignedIn={refresh} />
          </AuthShell>
        </div>
      )}
    </AuthContext.Provider>
  );
}

function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-cc-canvas/95 px-4">
      <div className="w-full max-w-sm rounded-xl border border-cc-border bg-cc-surface shadow-lg p-6">
        <div className="flex items-center gap-2 mb-5">
          <div className="w-8 h-8 rounded-lg bg-cc-cta text-cc-cta-text flex items-center justify-center">
            <Scissors className="w-4 h-4 stroke-[2.4]" />
          </div>
          <span className="text-base font-bold tracking-tight text-cc-text">
            Clip<span className="text-cc-accent-ink">Cut</span>
            <span className="ml-1 text-[11px] font-semibold uppercase tracking-wider text-cc-accent-ink/90">
              AI
            </span>
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}

function AuthForm({ me, onSignedIn }: { me: AuthMe; onSignedIn: () => Promise<void> }) {
  const registration = me.registration;
  const firstUser = Boolean(registration?.firstUser);
  const [mode, setMode] = useState<'login' | 'register'>(firstUser ? 'register' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordAgain, setPasswordAgain] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (firstUser) setMode('register');
  }, [firstUser]);

  const needsInvite = mode === 'register' && !registration?.open;
  const minLength = me.passwordMinLength;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (mode === 'register') {
      if (password.length < minLength) {
        setError(`Şifre en az ${minLength} karakter olmalı.`);
        return;
      }
      if (password !== passwordAgain) {
        setError('Şifreler aynı değil.');
        return;
      }
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        await authApi.login(username, password);
      } else {
        await authApi.register({
          username,
          password,
          inviteCode: inviteCode.trim() || undefined,
          setupToken: setupToken.trim() || undefined,
        });
      }
      setPassword('');
      setPasswordAgain('');
      await onSignedIn();
    } catch (err) {
      setError(err instanceof AuthRequestError ? err.message : 'Bağlantı hatası. Tekrar deneyin.');
      if (err instanceof AuthRequestError && err.code === 'REGISTRATION_CLOSED') void onSignedIn();
    } finally {
      setBusy(false);
    }
  }

  const inputClass =
    'w-full rounded-md border border-cc-border bg-cc-canvas px-3 py-2 text-sm text-cc-text placeholder:text-cc-muted focus:outline-none focus:border-cc-strong';

  return (
    <form onSubmit={submit} className="space-y-3">
      {!firstUser && (
        <div className="flex gap-1 p-0.5 rounded-lg bg-cc-subtle border border-cc-border mb-1">
          {(['login', 'register'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => {
                setMode(m);
                setError('');
              }}
              className={`flex-1 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                mode === m ? 'bg-cc-surface text-cc-text shadow-xs' : 'text-cc-muted hover:text-cc-text'
              }`}
            >
              {m === 'login' ? 'Giriş yap' : 'Kayıt ol'}
            </button>
          ))}
        </div>
      )}

      {firstUser && (
        <p className="text-xs text-cc-muted leading-relaxed">
          Henüz hesap yok. Oluşturacağınız ilk hesap <strong className="text-cc-text">yönetici</strong> olur;
          sonra kayıt kapanır ve başkalarını davet koduyla eklersiniz.
        </p>
      )}

      <label className="block">
        <span className="text-xs font-medium text-cc-secondary">Kullanıcı adı</span>
        <input
          className={`${inputClass} mt-1`}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          minLength={3}
          maxLength={32}
        />
      </label>

      <label className="block">
        <span className="text-xs font-medium text-cc-secondary">Şifre</span>
        <input
          className={`${inputClass} mt-1`}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          maxLength={256}
        />
      </label>

      {mode === 'register' && (
        <>
          <label className="block">
            <span className="text-xs font-medium text-cc-secondary">Şifre (tekrar)</span>
            <input
              className={`${inputClass} mt-1`}
              type="password"
              value={passwordAgain}
              onChange={(e) => setPasswordAgain(e.target.value)}
              autoComplete="new-password"
              required
              maxLength={256}
            />
          </label>
          <p className="text-[11px] text-cc-muted">En az {minLength} karakter.</p>

          {registration?.setupTokenRequired && (
            <label className="block">
              <span className="text-xs font-medium text-cc-secondary">Kurulum anahtarı</span>
              <input
                className={`${inputClass} mt-1`}
                type="password"
                value={setupToken}
                onChange={(e) => setSetupToken(e.target.value)}
                autoComplete="off"
                required
              />
              <span className="text-[11px] text-cc-muted">
                Sunucudaki AUTH_SETUP_TOKEN değeri.
              </span>
            </label>
          )}

          {needsInvite && (
            <label className="block">
              <span className="text-xs font-medium text-cc-secondary">Davet kodu</span>
              <input
                className={`${inputClass} mt-1`}
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                required
              />
              <span className="text-[11px] text-cc-muted">Kayıt kapalı; kodu yöneticiden alın.</span>
            </label>
          )}
        </>
      )}

      {error && (
        <p role="alert" className="text-xs text-cc-danger bg-cc-danger-soft rounded-md px-2.5 py-2">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className="w-full flex items-center justify-center gap-2 py-2 rounded-md bg-cc-cta text-cc-cta-text text-sm font-semibold hover:bg-cc-cta-hover disabled:opacity-60"
      >
        {busy ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : mode === 'login' ? (
          <LogIn className="w-4 h-4" />
        ) : (
          <UserPlus className="w-4 h-4" />
        )}
        {mode === 'login' ? 'Giriş yap' : firstUser ? 'Yönetici hesabını oluştur' : 'Hesap oluştur'}
      </button>
    </form>
  );
}
