import { createClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';

export const AUTHORIZED_VERCEL_DOMAIN = 'cbt-smpn2situraja.vercel.app';
export const BOOTSTRAPPED_ADMIN_EMAIL = 'smpnegeri2situraja@gmail.com';

/**
 * Konfigurasi terpusat nama-nama tabel Supabase PostgreSQL.
 * Ubah nilai di objek ini apabila struktur tabel di Supabase Anda memakai nama lain.
 */
export const SUPABASE_TABLES = {
  cbt_configs: 'cbt_configs',
  staff_access: 'staff_access',
  rooms: 'rooms',
  classes: 'classes',
  subjects: 'subjects',
  teachers: 'teachers',
  proctors: 'proctors',
  students: 'students',
  questions: 'questions',
  schedules: 'schedules',
  sessions: 'sessions',
  broadcasts: 'broadcasts',
  admin_accounts: 'admin_accounts',
} as const;

export type SupabaseTableKey = keyof typeof SUPABASE_TABLES;

const envMeta = (typeof import.meta !== 'undefined' && (import.meta as any).env) || {};

const rawSupabaseUrl = String(
  envMeta.VITE_SUPABASE_URL || envMeta.NEXT_PUBLIC_SUPABASE_URL || ''
)
  .trim()
  .replace(/\/+$/, '');
const rawSupabaseAnonKey = String(
  envMeta.VITE_SUPABASE_ANON_KEY ||
    envMeta.VITE_SUPABASE_PUBLISHABLE_KEY ||
    envMeta.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    envMeta.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    ''
).trim();

export const isSupabaseConfigured = Boolean(
  rawSupabaseUrl &&
    rawSupabaseAnonKey &&
    !rawSupabaseUrl.includes('YOUR_PROJECT_REF') &&
    !rawSupabaseAnonKey.includes('YOUR_SUPABASE_')
);

function extractProjectRef(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.split('.')[0] || 'cbt-smpn2-situraja';
  } catch {
    return 'cbt-smpn2-situraja';
  }
}

export const supabaseConfigMeta = {
  url: rawSupabaseUrl,
  projectRef: rawSupabaseUrl ? extractProjectRef(rawSupabaseUrl) : 'cbt-smpn2-situraja',
  hasAnonKey: Boolean(rawSupabaseAnonKey),
  configured: isSupabaseConfigured,
  redirectUrl: typeof window !== 'undefined' ? window.location.origin : `https://${AUTHORIZED_VERCEL_DOMAIN}`,
};

export const supabase: SupabaseClient<any, 'public', any> | null = isSupabaseConfigured
  ? createClient<any>(rawSupabaseUrl, rawSupabaseAnonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        storageKey: 'cbt_supabase_auth_v1',
      },
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    })
  : null;

export function getSupabaseClient(): SupabaseClient<any, 'public', any> {
  if (!supabase) {
    throw new Error(
      'Konfigurasi Supabase client (VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY) belum diatur di environment Vercel / .env.'
    );
  }
  return supabase;
}

export function getSupabaseDomainDiagnostics() {
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const isVercelHost =
    currentHost === AUTHORIZED_VERCEL_DOMAIN || currentHost.endsWith('.vercel.app');
  const projectRef = supabaseConfigMeta.projectRef;
  const hasRealRef = isSupabaseConfigured && projectRef !== 'cbt-smpn2-situraja';
  const baseProjectUrl = hasRealRef
    ? `https://supabase.com/dashboard/project/${projectRef}`
    : 'https://supabase.com/dashboard/projects';
  return {
    currentHost,
    isVercelHost,
    expectedVercelHost: AUTHORIZED_VERCEL_DOMAIN,
    supabaseUrl: supabaseConfigMeta.url,
    projectRef,
    configured: isSupabaseConfigured,
    supabaseDashboardCreateProjectUrl: 'https://supabase.com/dashboard/new',
    supabaseDashboardAuthUrl: hasRealRef ? `${baseProjectUrl}/auth/url-configuration` : baseProjectUrl,
    supabaseDashboardProvidersUrl: hasRealRef ? `${baseProjectUrl}/auth/providers` : baseProjectUrl,
    supabaseDashboardSqlUrl: hasRealRef ? `${baseProjectUrl}/sql/new` : baseProjectUrl,
  };
}

export interface SupabaseAuthProvidersStatus {
  checked: boolean;
  googleEnabled: boolean | null;
  emailEnabled: boolean | null;
  error?: string;
}

let cachedProvidersStatus: { checkedAt: number; value: SupabaseAuthProvidersStatus } | null = null;

export async function getSupabaseAuthProvidersStatus(options?: {
  forceRefresh?: boolean;
}): Promise<SupabaseAuthProvidersStatus> {
  if (!isSupabaseConfigured || !rawSupabaseUrl || !rawSupabaseAnonKey) {
    return {
      checked: false,
      googleEnabled: null,
      emailEnabled: null,
      error: 'Konfigurasi VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY belum diatur.',
    };
  }
  if (
    !options?.forceRefresh &&
    cachedProvidersStatus &&
    Date.now() - cachedProvidersStatus.checkedAt < 30_000
  ) {
    return cachedProvidersStatus.value;
  }
  try {
    const res = await fetch(`${rawSupabaseUrl}/auth/v1/settings`, {
      headers: {
        apikey: rawSupabaseAnonKey,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      return {
        checked: false,
        googleEnabled: null,
        emailEnabled: null,
        error: `HTTP ${res.status}`,
      };
    }
    const settings: any = await res.json();
    const ext = settings?.external && typeof settings.external === 'object' ? settings.external : {};
    const status: SupabaseAuthProvidersStatus = {
      checked: true,
      googleEnabled: typeof ext.google === 'boolean' ? ext.google : null,
      emailEnabled: typeof ext.email === 'boolean' ? ext.email : true,
    };
    cachedProvidersStatus = { checkedAt: Date.now(), value: status };
    return status;
  } catch (err: any) {
    return {
      checked: false,
      googleEnabled: null,
      emailEnabled: null,
      error: err?.message || String(err),
    };
  }
}

export function consumeSupabaseOAuthUrlError(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const searchParams = new URLSearchParams(window.location.search);
    const hashRaw = window.location.hash.startsWith('#')
      ? window.location.hash.slice(1)
      : window.location.hash;
    const hashParams = new URLSearchParams(hashRaw);

    const rawErr =
      searchParams.get('error_description') ||
      searchParams.get('error') ||
      hashParams.get('error_description') ||
      hashParams.get('error');
    if (!rawErr) return null;

    ['error', 'error_code', 'error_description'].forEach(k => {
      searchParams.delete(k);
      hashParams.delete(k);
    });
    const nextSearch = searchParams.toString();
    const nextHash = hashParams.toString();
    const cleanUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${
      nextHash ? `#${nextHash}` : ''
    }`;
    window.history.replaceState({}, document.title, cleanUrl);

    return formatSupabaseAuthError(rawErr);
  } catch {
    return null;
  }
}

let cachedAuthSession: Session | null = null;

if (supabase && typeof window !== 'undefined') {
  void supabase.auth.getSession().then(({ data }) => {
    cachedAuthSession = data?.session ?? null;
  });
  supabase.auth.onAuthStateChange((_event, session) => {
    cachedAuthSession = session ?? null;
  });
}

export async function getCurrentSupabaseSession(): Promise<Session | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    cachedAuthSession = data?.session ?? null;
    return cachedAuthSession;
  } catch {
    return cachedAuthSession;
  }
}

export function getCachedSupabaseUser(): User | null {
  return cachedAuthSession?.user ?? null;
}

export async function getCurrentSupabaseUser(): Promise<User | null> {
  const session = await getCurrentSupabaseSession();
  return session?.user ?? null;
}

export async function getCurrentSupabaseAccessToken(): Promise<string | null> {
  const session = await getCurrentSupabaseSession();
  return session?.access_token ?? null;
}

export function isSupabaseUserEmailVerified(user: User | null): boolean {
  if (!user || !user.email) return false;
  return Boolean(user.email_confirmed_at || user.confirmed_at || user.app_metadata?.provider === 'google');
}

export async function signInWithSupabaseGoogle(pendingRole?: string): Promise<void> {
  const client = getSupabaseClient();

  const providersStatus = await getSupabaseAuthProvidersStatus({ forceRefresh: true });
  if (providersStatus.checked && providersStatus.googleEnabled === false) {
    throw new Error('Unsupported provider: provider is not enabled');
  }

  const redirectTo =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : `https://${AUTHORIZED_VERCEL_DOMAIN}`;

  const { data, error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      queryParams: {
        access_type: 'offline',
        prompt: 'select_account',
      },
    },
  });
  if (error) {
    throw error;
  }
  if (!data?.url) {
    throw new Error('URL otorisasi Google OAuth tidak diterima dari server Supabase.');
  }

  // Probe the Supabase /auth/v1/authorize URL before navigating the browser tab so a disabled
  // provider returns its JSON error inside the UI instead of replacing the page with raw 400 JSON.
  try {
    const probeRes = await fetch(data.url, {
      method: 'GET',
      redirect: 'manual',
    });
    if (probeRes.type !== 'opaqueredirect' && probeRes.status >= 400) {
      let msg = '';
      try {
        const errJson: any = await probeRes.json();
        msg = errJson?.msg || errJson?.error_description || errJson?.message || errJson?.error || '';
      } catch {
        msg = await probeRes.text().catch(() => '');
      }
      throw new Error(msg || `Otorisasi Google gagal (HTTP ${probeRes.status}).`);
    }
  } catch (probeErr: any) {
    const lowerMsg = String(probeErr?.message || '').toLowerCase();
    if (
      lowerMsg.includes('provider is not enabled') ||
      lowerMsg.includes('unsupported provider') ||
      lowerMsg.includes('validation_failed') ||
      lowerMsg.includes('otorisasi google gagal')
    ) {
      throw probeErr;
    }
    if (providersStatus.checked && providersStatus.googleEnabled === false) {
      throw new Error('Unsupported provider: provider is not enabled');
    }
  }

  if (typeof window !== 'undefined' && pendingRole) {
    try {
      window.sessionStorage.setItem('cbt_pending_oauth_role', pendingRole);
    } catch {}
  }

  if (typeof window !== 'undefined') {
    window.location.assign(data.url);
  }
}

export async function signInWithSupabasePassword(email: string, password: string): Promise<Session> {
  const client = getSupabaseClient();
  const { data, error } = await client.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error || !data?.session) {
    throw error || new Error('Gagal masuk dengan akun Supabase.');
  }
  cachedAuthSession = data.session;
  return data.session;
}

export async function signOutSupabase(): Promise<void> {
  cachedAuthSession = null;
  if (!supabase) return;
  await supabase.auth.signOut();
}

export function subscribeSupabaseAuth(
  callback: (user: User | null, session: Session | null) => void
): () => void {
  if (!supabase) {
    callback(null, null);
    return () => {};
  }
  const {
    data: { subscription },
  } = supabase.auth.onAuthStateChange((_event, session) => {
    cachedAuthSession = session ?? null;
    callback(session?.user ?? null, session ?? null);
  });
  return () => {
    subscription.unsubscribe();
  };
}

export function formatSupabaseAuthError(error: unknown, fallback = 'Autentikasi Supabase gagal'): string {
  const raw = error instanceof Error ? error.message : String((error as any)?.message || error || '');
  const lower = raw.toLowerCase();
  const diag = getSupabaseDomainDiagnostics();

  if (
    lower.includes('provider is not enabled') ||
    lower.includes('unsupported provider') ||
    lower.includes('validation_failed')
  ) {
    return `Login Google OAuth belum diaktifkan di proyek Supabase (${diag.projectRef}). Aktifkan toggle Google di Supabase Dashboard → Authentication → Providers → Google, atau login menggunakan form Identitas/Email & Kata Sandi di atas.`;
  }
  if (lower.includes('redirect') || lower.includes('redirect_to')) {
    const activeUrl = typeof window !== 'undefined' ? window.location.origin : `https://${diag.expectedVercelHost}`;
    return `Redirect URL "${activeUrl}" belum ditambahkan di Supabase Authentication → URL Configuration → Redirect URLs.`;
  }
  if (lower.includes('invalid login credentials')) {
    return 'Email atau kata sandi Supabase tidak sesuai.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'Gagal menghubungi server Supabase. Periksa koneksi internet Anda dan URL Supabase.';
  }
  return raw || fallback;
}

export async function testSupabaseConnection(): Promise<{
  connected: boolean;
  latencyMs: number;
  offline: boolean;
  configured: boolean;
  error?: string;
}> {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!supabase) {
    return {
      connected: false,
      latencyMs: 1,
      offline: false,
      configured: false,
      error: 'VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY belum dikonfigurasi.',
    };
  }
  try {
    const session = await getCurrentSupabaseSession();
    if (!session?.access_token && typeof fetch === 'function') {
      const res = await fetch('/api/supabase/status');
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const latencyMs = Math.max(1, Math.round(now - started));
      if (res.ok) {
        const data: any = await res.json();
        return {
          connected: Boolean(data?.connected),
          latencyMs: typeof data?.latencyMs === 'number' ? data.latencyMs : latencyMs,
          offline: false,
          configured: Boolean(data?.configured ?? true),
          ...(data?.error ? { error: String(data.error) } : {}),
        };
      }
    }
    const { error } = await supabase
      .from(SUPABASE_TABLES.cbt_configs)
      .select('id', { count: 'exact' })
      .limit(1);
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(1, Math.round(now - started));
    if (error && !String(error.message || '').toLowerCase().includes('permission')) {
      const msgLower = String(error.message || '').toLowerCase();
      const isMissingTable =
        error.code === 'PGRST205' ||
        msgLower.includes('could not find the table') ||
        msgLower.includes('does not exist');
      return {
        connected: false,
        latencyMs,
        offline: false,
        configured: true,
        error: isMissingTable
          ? 'Tabel database belum dibuat di proyek Supabase ini. Jalankan supabase/schema.sql di SQL Editor Supabase.'
          : error.message,
      };
    }
    return {
      connected: true,
      latencyMs,
      offline: false,
      configured: true,
    };
  } catch (err: any) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      connected: false,
      latencyMs: Math.max(1, Math.round(now - started)),
      offline: typeof navigator !== 'undefined' && navigator.onLine === false,
      configured: true,
      error: err?.message || String(err),
    };
  }
}
