// Small client for the studio's /api/auth endpoints.

export interface AuthUserInfo {
  id: number;
  username: string;
  role: 'admin' | 'user';
  createdAt: number;
}

export interface RegistrationInfo {
  firstUser: boolean;
  open: boolean;
  adminOpened: boolean;
  mode: 'first-user' | 'open';
  setupTokenRequired: boolean;
}

export interface AuthMe {
  authEnabled: boolean;
  authenticated: boolean;
  user: AuthUserInfo | null;
  registration: RegistrationInfo | null;
  passwordMinLength: number;
}

export class AuthRequestError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string
  ) {
    super(message);
  }
}

/**
 * Error text for a response that did not come from the ClipCut server itself (no JSON body), such
 * as a hosting proxy, a preview environment or a firewall page.
 */
export function describeNonJsonAuthError(status: number): string {
  if (status === 403) {
    return 'İstek ClipCut sunucusuna ulaşmadan reddedildi (403). Uygulamanın önündeki barındırma ya da önizleme ortamı bu isteği engelliyor; uygulamayı doğrudan kendi adresinden açıp tekrar deneyin.';
  }
  if (status === 404) {
    return 'Giriş servisi bulunamadı (404). Uygulama, ClipCut sunucusu (server.ts) olmadan yalnızca arayüz olarak çalışıyor olabilir.';
  }
  if (status === 502 || status === 503 || status === 504) {
    return `ClipCut sunucusuna şu an ulaşılamıyor (${status}). Sunucunun çalıştığından emin olup tekrar deneyin.`;
  }
  return `Sunucu hatası (${status}).`;
}

async function authRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/auth${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  let body: Record<string, unknown> = {};
  let isJson = false;
  try {
    body = (await res.json()) as Record<string, unknown>;
    isJson = true;
  } catch {
    // Non-JSON (e.g. a proxy error page).
  }
  if (!res.ok) {
    const message =
      typeof body.error === 'string'
        ? body.error
        : isJson
          ? `Sunucu hatası (${res.status}).`
          : describeNonJsonAuthError(res.status);
    const code = typeof body.code === 'string' ? body.code : isJson ? undefined : 'UPSTREAM_REJECTED';
    throw new AuthRequestError(message, res.status, code);
  }
  return body as T;
}

export const authApi = {
  me: () => authRequest<AuthMe>('/me'),
  login: (username: string, password: string) =>
    authRequest<{ user: AuthUserInfo }>('/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  register: (payload: { username: string; password: string; inviteCode?: string; setupToken?: string }) =>
    authRequest<{ user: AuthUserInfo }>('/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logout: () => authRequest<{ ok: true }>('/logout', { method: 'POST', body: '{}' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    authRequest<{ ok: true }>('/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  listUsers: () =>
    authRequest<{ users: AuthUserInfo[]; registration: RegistrationInfo }>('/users'),
  deleteUser: (id: number) => authRequest<{ ok: true }>(`/users/${id}`, { method: 'DELETE' }),
  setRegistrationOpen: (open: boolean) =>
    authRequest<{ registration: RegistrationInfo }>('/registration', {
      method: 'POST',
      body: JSON.stringify({ open }),
    }),
  createInvite: () =>
    authRequest<{ code: string; expiresAt: number }>('/invites', { method: 'POST', body: '{}' }),
};

export const AUTH_REQUIRED_EVENT = 'clipcut:auth-required';

let interceptorInstalled = false;

/**
 * Watches the app's own /api calls: a 401 from anything but /api/auth means the
 * session ended (expired, signed out elsewhere), so the login screen is shown again
 * on top of the studio without losing unsaved work.
 */
export function installAuthInterceptor(): void {
  if (interceptorInstalled || typeof window === 'undefined' || typeof window.fetch !== 'function') {
    return;
  }
  interceptorInstalled = true;
  const originalFetch = window.fetch.bind(window);
  const wrappedFetch: typeof window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await originalFetch(input, init);
    if (res.status === 401) {
      try {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        const url = new URL(raw, window.location.href);
        if (
          url.origin === window.location.origin &&
          url.pathname.startsWith('/api/') &&
          !url.pathname.startsWith('/api/auth/')
        ) {
          window.dispatchEvent(new CustomEvent(AUTH_REQUIRED_EVENT));
        }
      } catch {
        // Unparseable URL: not ours.
      }
    }
    return res;
  };

  try {
    const desc = Object.getOwnPropertyDescriptor(window, 'fetch');
    if (desc && !desc.writable) {
      if (desc.configurable) {
        Object.defineProperty(window, 'fetch', {
          value: wrappedFetch,
          writable: true,
          configurable: true,
        });
      }
      // If fetch is non-writable and non-configurable (sandboxed iframe), skip gracefully.
      return;
    }
    window.fetch = wrappedFetch;
  } catch {
    // Some embedded runtimes expose a getter-only fetch on Window; do not crash the studio.
  }
}
