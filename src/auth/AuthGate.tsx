import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Moon,
  Scissors,
  ShieldAlert,
  Sun,
  Ticket,
  User,
  WifiOff,
} from 'lucide-react';
import studioHeroImg from '../assets/images/clipcut_studio_login_1797022718474.jpg';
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

type SurfaceTheme = 'dark' | 'light';

const DISPLAY_FONT_CLASS = "font-['Bricolage_Grotesque','Plus_Jakarta_Sans',sans-serif]";

function readInitialAuthTheme(): SurfaceTheme {
  try {
    const saved = window.localStorage.getItem('clipcut_auth_theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage access errors
  }
  return 'dark';
}

/**
 * Shows the ClipCut login / sign-up screen until the server reports a session, then
 * renders the studio. If the session ends later, the login form appears over the
 * studio (which stays mounted, so nothing in progress is lost).
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>({ kind: 'loading' });
  // Once the studio has been shown it stays mounted for the rest of the page's life.
  const [studioMounted, setStudioMounted] = useState(false);
  const [authTheme, setAuthTheme] = useState<SurfaceTheme>(readInitialAuthTheme);

  const toggleAuthTheme = useCallback(() => {
    setAuthTheme((prev) => {
      const next: SurfaceTheme = prev === 'dark' ? 'light' : 'dark';
      try {
        window.localStorage.setItem('clipcut_auth_theme', next);
      } catch {
        // ignore storage access errors
      }
      return next;
    });
  }, []);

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
    const isDark = authTheme === 'dark';
    return (
      <div
        className={`min-h-screen flex flex-col items-center justify-center gap-4 px-6 ${
          isDark ? 'bg-[#090B0F] text-[#F4F6F9]' : 'bg-[#F8F9FB] text-[#111318]'
        }`}
      >
        <BrandMark tone={isDark ? 'dark' : 'light'} />
        <div
          className={`flex items-center gap-2.5 text-xs ${
            isDark ? 'text-white/55' : 'text-[#5A6070]'
          }`}
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00CAE0]" />
          <span>Oturum kontrol ediliyor</span>
        </div>
      </div>
    );
  }

  if (state.kind === 'unreachable' && !studioMounted) {
    const isDark = authTheme === 'dark';
    return (
      <FullPageAuthLayout theme={authTheme} onToggleTheme={toggleAuthTheme}>
        <div className="space-y-6">
          <div
            className={`w-11 h-11 rounded-xl border flex items-center justify-center ${
              isDark
                ? 'border-white/10 bg-white/[0.04] text-[#F87171]'
                : 'border-[#E2E5EB] bg-[#FEF2F2] text-[#DC2626]'
            }`}
          >
            <WifiOff className="w-5 h-5" />
          </div>
          <div>
            <h1
              className={`${DISPLAY_FONT_CLASS} text-[28px] font-bold tracking-[-0.025em] leading-[1.15] ${
                isDark ? 'text-[#F5F7FA]' : 'text-[#111318]'
              }`}
            >
              Sunucuya ulaşılamadı
            </h1>
            <p
              className={`mt-2.5 text-sm leading-relaxed ${
                isDark ? 'text-white/60' : 'text-[#5A6070]'
              }`}
            >
              Stüdyo oturum servisine şu an bağlanılamıyor. Ağ bağlantınızı kontrol edip tekrar deneyin.
            </p>
            {state.message && (
              <p
                className={`mt-3 font-mono text-xs rounded-lg border px-3 py-2 break-words ${
                  isDark
                    ? 'border-white/10 bg-white/[0.03] text-white/65'
                    : 'border-[#E2E5EB] bg-[#F1F3F7] text-[#4B5563]'
                }`}
              >
                {state.message}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setState({ kind: 'loading' });
              void refresh();
            }}
            className={`w-full min-h-[46px] rounded-xl text-sm font-semibold transition-colors duration-150 cursor-pointer ${
              isDark
                ? 'bg-[#00CAE0] text-[#041418] hover:bg-[#1ADAF0]'
                : 'bg-[#0F1117] text-white hover:bg-[#232734]'
            }`}
          >
            Tekrar dene
          </button>
        </div>
      </FullPageAuthLayout>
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
      {me && !signedIn &&
        (studioMounted ? (
          <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/65 backdrop-blur-md p-4">
            <div className="w-full max-w-[430px] rounded-2xl border border-cc-border bg-cc-surface shadow-2xl p-7">
              <div className="mb-5">
                <BrandMark tone="adaptive" />
              </div>
              <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-cc-warning/30 bg-cc-warning/10 px-3.5 py-2.5 text-xs text-cc-warning">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">
                  Oturumunuz sona erdi. Çalışmanız korundu — kaldığınız yerden devam etmek için tekrar giriş yapın.
                </span>
              </div>
              <AuthForm me={me} onSignedIn={refresh} variant="modal" />
            </div>
          </div>
        ) : (
          <FullPageAuthLayout theme={authTheme} onToggleTheme={toggleAuthTheme}>
            <AuthForm me={me} onSignedIn={refresh} variant="page" theme={authTheme} />
          </FullPageAuthLayout>
        ))}
    </AuthContext.Provider>
  );
}

function BrandMark({ tone }: { tone: 'dark' | 'light' | 'hero' | 'adaptive' }) {
  const iconBox =
    tone === 'hero'
      ? 'border-white/15 bg-white/[0.08] backdrop-blur-md text-[#22DCF0]'
      : tone === 'dark'
        ? 'border-white/12 bg-white/[0.06] text-[#22DCF0]'
        : tone === 'light'
          ? 'border-[#E2E5EB] bg-[#0F1117] text-[#22DCF0]'
          : 'border-cc-border bg-cc-cta text-cc-cta-text';

  const wordColor =
    tone === 'hero' || tone === 'dark'
      ? 'text-white'
      : tone === 'light'
        ? 'text-[#111318]'
        : 'text-cc-text';

  const accentColor =
    tone === 'hero' || tone === 'dark'
      ? 'text-[#22DCF0]'
      : tone === 'light'
        ? 'text-[#008EA0]'
        : 'text-cc-accent-ink';

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconBox}`}>
        <Scissors className="w-4 h-4 stroke-[2.3]" />
      </div>
      <div className="flex items-baseline gap-1.5">
        <span
          className={`${DISPLAY_FONT_CLASS} text-[19px] font-bold tracking-[-0.03em] leading-none ${wordColor}`}
        >
          Clip<span className={accentColor}>Cut</span>
        </span>
        <span
          className={`text-[10px] font-semibold uppercase tracking-[0.22em] leading-none ${accentColor} opacity-90`}
        >
          AI
        </span>
      </div>
    </div>
  );
}

function FullPageAuthLayout({
  theme,
  onToggleTheme,
  children,
}: {
  theme: SurfaceTheme;
  onToggleTheme: () => void;
  children: ReactNode;
}) {
  const [heroError, setHeroError] = useState(false);
  const isDark = theme === 'dark';

  return (
    <div
      className={`min-h-screen w-full grid lg:grid-cols-[1.12fr_0.88fr] xl:grid-cols-[1.18fr_0.82fr] transition-colors duration-200 ${
        isDark ? 'bg-[#090B0F] text-[#F5F7FA]' : 'bg-[#FAFBFD] text-[#111318]'
      }`}
    >
      {/* Left: Editorial Cinema Post-Production Showcase */}
      <aside className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-[#07090C] border-r border-white/[0.08] p-10 xl:p-14 select-none">
        {!heroError ? (
          <img
            src={studioHeroImg}
            alt="ClipCut AI renk düzenleme ve video kurgu stüdyosu"
            referrerPolicy="no-referrer"
            onError={() => setHeroError(true)}
            className="absolute inset-0 h-full w-full object-cover object-center"
          />
        ) : (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(ellipse_at_60%_38%,rgba(0,202,224,0.16),transparent_55%),radial-gradient(ellipse_at_20%_80%,rgba(217,119,6,0.14),transparent_50%),linear-gradient(160deg,#0C1017_0%,#06070A_100%)]"
          />
        )}

        {/* Measured multi-stop scrim preserving warm oak & cinema monitor focal zone */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#07090C] via-[#07090C]/45 to-[#07090C]/35"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#07090C]/60 via-transparent to-[#07090C]/35"
        />

        {/* Top Bar: Brand Identity */}
        <div className="relative z-10 flex items-center justify-between">
          <BrandMark tone="hero" />
        </div>

        {/* Bottom Editorial Composition */}
        <div className="relative z-10 max-w-xl">
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#22DCF0]">
            Post-Prodüksiyon Stüdyosu
          </p>
          <h2
            className={`${DISPLAY_FONT_CLASS} mt-3 text-[clamp(2rem,3vw,2.9rem)] font-bold leading-[1.08] tracking-[-0.03em] text-white [text-wrap:balance]`}
          >
            Kurguda yeni hız, stüdyo hassasiyetinde.
          </h2>
          <p className="mt-4 max-w-md text-[15px] leading-relaxed text-white/70">
            Zaman çizelgesi, akıllı altyazı, çoklu seslendirme ve anlık kesim araçları tek bir akıcı çalışma alanında.
          </p>

          <dl className="mt-9 pt-6 border-t border-white/15 grid grid-cols-3 gap-6">
            <div>
              <dt className="text-xs font-semibold text-white">Kare Hassasiyeti</dt>
              <dd className="mt-1 text-xs leading-relaxed text-white/55">
                Gerçek zamanlı akıcı önizleme
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-white">Akıllı Altyazı</dt>
              <dd className="mt-1 text-xs leading-relaxed text-white/55">
                Otomatik zamanlama ve tipografi
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-white">Ses Stüdyosu</dt>
              <dd className="mt-1 text-xs leading-relaxed text-white/55">
                Doğal dublaj ve katman miksi
              </dd>
            </div>
          </dl>
        </div>
      </aside>

      {/* Right: Architectural Authentication Surface */}
      <main className="relative flex flex-col justify-between min-h-screen px-6 py-6 sm:px-12 lg:px-14 xl:px-16">
        {isDark && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-[radial-gradient(ellipse_at_50%_-20%,rgba(0,202,224,0.10),transparent_70%)]"
          />
        )}

        {/* Top Utility Row */}
        <header className="relative z-10 flex items-center justify-between">
          <div className="lg:hidden">
            <BrandMark tone={isDark ? 'dark' : 'light'} />
          </div>
          <div className="hidden lg:block" />
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'Açık temaya geç' : 'Koyu temaya geç'}
            title={isDark ? 'Açık tema' : 'Koyu tema'}
            className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00CAE0]/50 ${
              isDark
                ? 'border-white/10 bg-white/[0.04] text-white/70 hover:text-white hover:border-white/20'
                : 'border-[#E2E5EB] bg-white text-[#5A6070] hover:text-[#111318] hover:border-[#C9CFD9]'
            }`}
          >
            {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </header>

        {/* Mobile / Tablet Compact Cinema Header */}
        <div className="relative z-10 mt-5 lg:hidden">
          <div className="relative h-40 sm:h-48 w-full overflow-hidden rounded-2xl border border-white/10 bg-[#07090C]">
            {!heroError && (
              <img
                src={studioHeroImg}
                alt="ClipCut AI video kurgu stüdyosu"
                referrerPolicy="no-referrer"
                onError={() => setHeroError(true)}
                className="h-full w-full object-cover object-center"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#07090C]/90 via-[#07090C]/35 to-transparent" />
            <div className="absolute inset-x-5 bottom-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#22DCF0]">
                Post-Prodüksiyon Stüdyosu
              </p>
              <p
                className={`${DISPLAY_FONT_CLASS} mt-1 text-lg font-bold tracking-[-0.02em] text-white leading-snug`}
              >
                Kurguda yeni hız, stüdyo hassasiyetinde.
              </p>
            </div>
          </div>
        </div>

        {/* Centered Auth Form Stage */}
        <div className="relative z-10 my-auto w-full max-w-[404px] mx-auto py-8 lg:py-10">
          {children}
        </div>

        {/* Subtle Footer */}
        <footer
          className={`relative z-10 flex items-center justify-between text-[11px] ${
            isDark ? 'text-white/35' : 'text-[#8A909E]'
          }`}
        >
          <span>© {new Date().getFullYear()} ClipCut AI</span>
          <span>Güvenli stüdyo oturumu</span>
        </footer>
      </main>
    </div>
  );
}

function AuthForm({
  me,
  onSignedIn,
  variant = 'page',
  theme = 'dark',
}: {
  me: AuthMe;
  onSignedIn: () => Promise<void>;
  variant?: 'page' | 'modal';
  theme?: SurfaceTheme;
}) {
  const registration = me.registration;
  const firstUser = Boolean(registration?.firstUser);
  const [mode, setMode] = useState<'login' | 'register'>(firstUser ? 'register' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordAgain, setPasswordAgain] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showPasswordAgain, setShowPasswordAgain] = useState(false);
  const [inviteCode, setInviteCode] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (firstUser) setMode('register');
  }, [firstUser]);

  const needsInvite = mode === 'register' && !registration?.open;
  const minLength = me.passwordMinLength;
  const passwordLengthOk = password.length >= minLength;
  const filledSegments =
    password.length === 0
      ? 0
      : passwordLengthOk
        ? 5
        : Math.max(1, Math.min(4, Math.floor((password.length / Math.max(1, minLength)) * 5)));
  const passwordsChecked = passwordAgain.length > 0;
  const passwordsMatch = password === passwordAgain;

  const isModal = variant === 'modal';
  const isDark = !isModal && theme === 'dark';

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

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError('');
    setShowPassword(false);
    setShowPasswordAgain(false);
  };

  // Surface-calibrated styling tokens
  const headingClass = isModal
    ? 'text-cc-text'
    : isDark
      ? 'text-[#F5F7FA]'
      : 'text-[#111318]';

  const subtitleClass = isModal
    ? 'text-cc-muted'
    : isDark
      ? 'text-white/55'
      : 'text-[#5A6070]';

  const labelClass = isModal
    ? 'text-cc-secondary'
    : isDark
      ? 'text-white/75'
      : 'text-[#374151]';

  const helperClass = isModal
    ? 'text-cc-muted'
    : isDark
      ? 'text-white/45'
      : 'text-[#6B7280]';

  const fieldShellClass = isModal
    ? 'border-cc-border bg-cc-canvas focus-within:border-cc-accent focus-within:ring-2 focus-within:ring-cc-accent/20'
    : isDark
      ? 'border-white/[0.11] bg-[#12151C] hover:border-white/20 focus-within:border-[#00CAE0] focus-within:bg-[#141821] focus-within:ring-2 focus-within:ring-[#00CAE0]/20'
      : 'border-[#DCE0E8] bg-white hover:border-[#BFC6D4] focus-within:border-[#008EA0] focus-within:ring-2 focus-within:ring-[#00CAE0]/20';

  const inputTextClass = isModal
    ? 'text-cc-text placeholder:text-cc-muted/70'
    : isDark
      ? 'text-[#F5F7FA] placeholder:text-white/30'
      : 'text-[#111318] placeholder:text-[#9CA3AF]';

  const iconToneClass = isModal
    ? 'text-cc-muted group-focus-within:text-cc-accent-ink'
    : isDark
      ? 'text-white/35 group-focus-within:text-[#22DCF0]'
      : 'text-[#8A909E] group-focus-within:text-[#008EA0]';

  const tabTrackClass = isModal
    ? 'border-cc-border bg-cc-subtle'
    : isDark
      ? 'border-white/[0.09] bg-[#11141B]'
      : 'border-[#E2E5EB] bg-[#EFF1F5]';

  const tabActiveClass = isModal
    ? 'bg-cc-surface text-cc-text shadow-xs border border-cc-border/80'
    : isDark
      ? 'bg-[#1C212C] text-white border border-white/10 shadow-sm'
      : 'bg-white text-[#111318] border border-[#E2E5EB] shadow-xs';

  const tabIdleClass = isModal
    ? 'text-cc-muted hover:text-cc-text border border-transparent'
    : isDark
      ? 'text-white/50 hover:text-white/85 border border-transparent'
      : 'text-[#5A6070] hover:text-[#111318] border border-transparent';

  const ctaClass = isModal
    ? 'bg-cc-cta text-cc-cta-text hover:bg-cc-cta-hover'
    : isDark
      ? 'bg-[#00CAE0] text-[#041418] hover:bg-[#1CDCF0] shadow-[0_10px_30px_-12px_rgba(0,202,224,0.55)]'
      : 'bg-[#0F1117] text-white hover:bg-[#222633] shadow-[0_10px_24px_-12px_rgba(15,17,23,0.45)]';

  const titleText = firstUser
    ? 'Stüdyonuzu kurun'
    : mode === 'login'
      ? 'Tekrar hoş geldiniz'
      : 'Yeni hesap oluşturun';

  const subtitleText = firstUser
    ? 'Oluşturacağınız ilk hesap yönetici olur; ardından ekibinizi davet koduyla ekleyebilirsiniz.'
    : mode === 'login'
      ? 'Projelerinize ve zaman çizelgenize devam etmek için giriş yapın.'
      : 'ClipCut AI çalışma alanına katılmak için bilgilerinizi girin.';

  return (
    <div>
      {/* Header */}
      <div className={isModal ? 'mb-5' : 'mb-7'}>
        <h1
          className={`${DISPLAY_FONT_CLASS} ${isModal ? 'text-[22px]' : 'text-[28px] sm:text-[31px]'} font-bold tracking-[-0.025em] leading-[1.15] ${headingClass}`}
        >
          {titleText}
        </h1>
        <p className={`mt-2 text-sm leading-relaxed ${subtitleClass}`}>{subtitleText}</p>
      </div>

      {/* Mode Switcher */}
      {!firstUser && (
        <div
          role="tablist"
          aria-label="Oturum modu"
          className={`grid grid-cols-2 gap-1 p-1 rounded-xl border mb-6 ${tabTrackClass}`}
        >
          {(['login', 'register'] as const).map((m) => {
            const active = mode === m;
            return (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchMode(m)}
                className={`py-2 rounded-[9px] text-[13px] font-semibold transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00CAE0]/40 ${
                  active ? tabActiveClass : tabIdleClass
                }`}
              >
                {m === 'login' ? 'Giriş yap' : 'Kayıt ol'}
              </button>
            );
          })}
        </div>
      )}

      <form onSubmit={submit} className="space-y-4">
        {/* Username */}
        <label className="block">
          <span className={`block text-xs font-medium mb-1.5 ${labelClass}`}>Kullanıcı adı</span>
          <div
            className={`group flex items-center gap-2.5 rounded-xl border px-3.5 min-h-[46px] transition-all duration-150 ${fieldShellClass}`}
          >
            <User className={`w-4 h-4 shrink-0 transition-colors duration-150 ${iconToneClass}`} />
            <input
              className={`w-full bg-transparent text-sm focus:outline-none ${inputTextClass}`}
              placeholder="kullanici_adi"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
              minLength={3}
              maxLength={32}
            />
          </div>
        </label>

        {/* Password */}
        <div>
          <label className="block">
            <span className={`block text-xs font-medium mb-1.5 ${labelClass}`}>Şifre</span>
            <div
              className={`group flex items-center gap-2.5 rounded-xl border px-3.5 min-h-[46px] transition-all duration-150 ${fieldShellClass}`}
            >
              <Lock className={`w-4 h-4 shrink-0 transition-colors duration-150 ${iconToneClass}`} />
              <input
                className={`w-full bg-transparent text-sm focus:outline-none ${inputTextClass}`}
                type={showPassword ? 'text' : 'password'}
                placeholder={mode === 'login' ? 'Şifreniz' : `En az ${minLength} karakter`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                required
                maxLength={256}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                className={`p-1 -mr-1 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00CAE0]/40 ${
                  isDark
                    ? 'text-white/40 hover:text-white/80'
                    : 'text-[#8A909E] hover:text-[#111318]'
                }`}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </label>

          {/* Live minimum length indicator on registration */}
          {mode === 'register' && (
            <div className="mt-2.5 space-y-1.5">
              <div className="grid grid-cols-5 gap-1.5" aria-hidden="true">
                {[1, 2, 3, 4, 5].map((seg) => (
                  <div
                    key={seg}
                    className={`h-1 rounded-full transition-colors duration-200 ${
                      seg <= filledSegments
                        ? passwordLengthOk
                          ? 'bg-[#10B981]'
                          : 'bg-[#00CAE0]'
                        : isModal
                          ? 'bg-cc-subtle'
                          : isDark
                            ? 'bg-white/10'
                            : 'bg-[#E5E7EB]'
                    }`}
                  />
                ))}
              </div>
              <div className="flex items-center justify-between text-[11px]">
                <span
                  className={`inline-flex items-center gap-1 ${
                    passwordLengthOk
                      ? isDark
                        ? 'text-[#34D399]'
                        : 'text-[#059669]'
                      : helperClass
                  }`}
                >
                  {passwordLengthOk && <Check className="w-3 h-3" />}
                  {passwordLengthOk ? 'Minimum uzunluk sağlandı' : `En az ${minLength} karakter`}
                </span>
                <span className={`font-mono tabular-nums ${helperClass}`}>
                  {password.length}/{minLength}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Register-only fields */}
        {mode === 'register' && (
          <>
            <label className="block">
              <div className="flex items-center justify-between mb-1.5">
                <span className={`text-xs font-medium ${labelClass}`}>Şifre (tekrar)</span>
                {passwordsChecked && (
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                      passwordsMatch
                        ? isDark
                          ? 'text-[#34D399]'
                          : 'text-[#059669]'
                        : isDark
                          ? 'text-[#F87171]'
                          : 'text-[#DC2626]'
                    }`}
                  >
                    {passwordsMatch ? (
                      <>
                        <Check className="w-3 h-3" />
                        Eşleşiyor
                      </>
                    ) : (
                      'Eşleşmiyor'
                    )}
                  </span>
                )}
              </div>
              <div
                className={`group flex items-center gap-2.5 rounded-xl border px-3.5 min-h-[46px] transition-all duration-150 ${fieldShellClass}`}
              >
                <Lock className={`w-4 h-4 shrink-0 transition-colors duration-150 ${iconToneClass}`} />
                <input
                  className={`w-full bg-transparent text-sm focus:outline-none ${inputTextClass}`}
                  type={showPasswordAgain ? 'text' : 'password'}
                  placeholder="Şifrenizi tekrar girin"
                  value={passwordAgain}
                  onChange={(e) => setPasswordAgain(e.target.value)}
                  autoComplete="new-password"
                  required
                  maxLength={256}
                />
                <button
                  type="button"
                  onClick={() => setShowPasswordAgain((v) => !v)}
                  aria-label={showPasswordAgain ? 'Şifre tekrarını gizle' : 'Şifre tekrarını göster'}
                  className={`p-1 -mr-1 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00CAE0]/40 ${
                    isDark
                      ? 'text-white/40 hover:text-white/80'
                      : 'text-[#8A909E] hover:text-[#111318]'
                  }`}
                >
                  {showPasswordAgain ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            {registration?.setupTokenRequired && (
              <label className="block">
                <span className={`block text-xs font-medium mb-1.5 ${labelClass}`}>
                  Kurulum anahtarı
                </span>
                <div
                  className={`group flex items-center gap-2.5 rounded-xl border px-3.5 min-h-[46px] transition-all duration-150 ${fieldShellClass}`}
                >
                  <KeyRound className={`w-4 h-4 shrink-0 transition-colors duration-150 ${iconToneClass}`} />
                  <input
                    className={`w-full bg-transparent text-sm focus:outline-none ${inputTextClass}`}
                    type="password"
                    placeholder="Sunucu kurulum anahtarı"
                    value={setupToken}
                    onChange={(e) => setSetupToken(e.target.value)}
                    autoComplete="off"
                    required
                  />
                </div>
                <span className={`block mt-1.5 text-[11px] ${helperClass}`}>
                  Sunucu ortamındaki{' '}
                  <code className="font-mono text-[10.5px]">AUTH_SETUP_TOKEN</code> değeri.
                </span>
              </label>
            )}

            {needsInvite && (
              <label className="block">
                <span className={`block text-xs font-medium mb-1.5 ${labelClass}`}>Davet kodu</span>
                <div
                  className={`group flex items-center gap-2.5 rounded-xl border px-3.5 min-h-[46px] transition-all duration-150 ${fieldShellClass}`}
                >
                  <Ticket className={`w-4 h-4 shrink-0 transition-colors duration-150 ${iconToneClass}`} />
                  <input
                    className={`w-full bg-transparent font-mono text-sm tracking-wide focus:outline-none ${inputTextClass}`}
                    placeholder="XXXX-XXXX"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    required
                  />
                </div>
                <span className={`block mt-1.5 text-[11px] ${helperClass}`}>
                  Kayıt şu an davetle açık; kodu stüdyo yöneticinizden alabilirsiniz.
                </span>
              </label>
            )}
          </>
        )}

        {/* Inline Error Alert */}
        {error && (
          <div
            role="alert"
            className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
              isModal
                ? 'border-cc-danger/30 bg-cc-danger-soft text-cc-danger'
                : isDark
                  ? 'border-[#F87171]/30 bg-[#F87171]/10 text-[#FCA5A5]'
                  : 'border-[#DC2626]/25 bg-[#FEF2F2] text-[#B91C1C]'
            }`}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Primary Submit CTA */}
        <button
          type="submit"
          disabled={busy}
          className={`group mt-2 w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-all duration-150 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00CAE0]/50 ${ctaClass}`}
        >
          {busy ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <>
              <span>
                {mode === 'login'
                  ? 'Stüdyoya gir'
                  : firstUser
                    ? 'Yönetici hesabını oluştur'
                    : 'Hesap oluştur'}
              </span>
              <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </>
          )}
        </button>
      </form>

      {/* Secondary Mode Switch Link */}
      {!firstUser && (
        <div
          className={`mt-6 pt-5 border-t text-center text-xs ${
            isModal
              ? 'border-cc-border text-cc-muted'
              : isDark
                ? 'border-white/[0.08] text-white/50'
                : 'border-[#E6E9F0] text-[#5A6070]'
          }`}
        >
          {mode === 'login' ? (
            <>
              Henüz hesabınız yok mu?{' '}
              <button
                type="button"
                onClick={() => switchMode('register')}
                className={`font-semibold transition-colors cursor-pointer ${
                  isModal
                    ? 'text-cc-accent-ink hover:underline'
                    : isDark
                      ? 'text-[#22DCF0] hover:text-[#6CE8F7]'
                      : 'text-[#008EA0] hover:text-[#006D7B]'
                }`}
              >
                Kayıt olun
              </button>
            </>
          ) : (
            <>
              Zaten hesabınız var mı?{' '}
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`font-semibold transition-colors cursor-pointer ${
                  isModal
                    ? 'text-cc-accent-ink hover:underline'
                    : isDark
                      ? 'text-[#22DCF0] hover:text-[#6CE8F7]'
                      : 'text-[#008EA0] hover:text-[#006D7B]'
                }`}
              >
                Giriş yapın
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
