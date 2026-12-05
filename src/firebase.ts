import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  browserLocalPersistence,
  setPersistence,
  signOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  Firestore,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import rawFirebaseConfig from '../firebase-applet-config.json';

export const AUTHORIZED_VERCEL_DOMAIN = 'cbt-smpn2situraja.vercel.app';

const envMeta = (typeof import.meta !== 'undefined' && (import.meta as any).env) || {};

const firebaseConfig = {
  projectId: String(envMeta.VITE_FIREBASE_PROJECT_ID || rawFirebaseConfig.projectId || '').trim(),
  appId: String(envMeta.VITE_FIREBASE_APP_ID || rawFirebaseConfig.appId || '').trim(),
  apiKey: String(envMeta.VITE_FIREBASE_API_KEY || rawFirebaseConfig.apiKey || '').trim(),
  authDomain: String(envMeta.VITE_FIREBASE_AUTH_DOMAIN || rawFirebaseConfig.authDomain || '').trim(),
  firestoreDatabaseId: String(
    envMeta.VITE_FIREBASE_DATABASE_ID || rawFirebaseConfig.firestoreDatabaseId || '(default)'
  ).trim(),
  storageBucket: String(
    envMeta.VITE_FIREBASE_STORAGE_BUCKET || rawFirebaseConfig.storageBucket || ''
  ).trim(),
  messagingSenderId: String(
    envMeta.VITE_FIREBASE_MESSAGING_SENDER_ID || rawFirebaseConfig.messagingSenderId || ''
  ).trim(),
};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function initFirestoreClient(firebaseApp: FirebaseApp, databaseId: string): Firestore {
  const targetDbId = databaseId && databaseId !== '(default)' ? databaseId : undefined;
  try {
    return initializeFirestore(
      firebaseApp,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      targetDbId
    );
  } catch {
    try {
      return initializeFirestore(
        firebaseApp,
        {
          experimentalAutoDetectLongPolling: true,
          localCache: memoryLocalCache(),
        },
        targetDbId
      );
    } catch {
      return targetDbId ? getFirestore(firebaseApp, targetDbId) : getFirestore(firebaseApp);
    }
  }
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = initFirestoreClient(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

if (typeof window !== 'undefined') {
  void setPersistence(auth, browserLocalPersistence).catch(() => {});
}

export const firebaseConfigMeta = {
  projectId: firebaseConfig.projectId,
  appId: firebaseConfig.appId,
  authDomain: firebaseConfig.authDomain,
  firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
  storageBucket: firebaseConfig.storageBucket,
  apiKey: firebaseConfig.apiKey,
};

export function getFirebaseDomainDiagnostics() {
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
  const isVercelHost =
    currentHost === AUTHORIZED_VERCEL_DOMAIN || currentHost.endsWith('.vercel.app');
  const projectId = firebaseConfig.projectId || 'folkloric-plateau-ppthm';
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';

  return {
    currentHost,
    isVercelHost,
    expectedVercelHost: AUTHORIZED_VERCEL_DOMAIN,
    authDomain: firebaseConfig.authDomain,
    projectId,
    databaseId,
    firebaseConsoleAuthUrl: `https://console.firebase.google.com/project/${projectId}/authentication/settings`,
    firebaseConsoleFirestoreUrl: `https://console.firebase.google.com/project/${projectId}/firestore/databases/${encodeURIComponent(databaseId)}/data`,
  };
}

export function formatFirebaseAuthError(error: unknown, fallback = 'Autentikasi Google gagal'): string {
  const code = String((error as any)?.code || '');
  const raw = error instanceof Error ? error.message : String(error || '');
  const diag = getFirebaseDomainDiagnostics();

  if (code === 'auth/unauthorized-domain' || raw.includes('auth/unauthorized-domain')) {
    const activeDomain = diag.currentHost || diag.expectedVercelHost;
    return `Domain "${activeDomain}" belum didaftarkan di Authorized Domains Firebase Authentication. Buka Firebase Console (${diag.projectId}) → Authentication → Settings → Authorized domains, lalu tambahkan "${activeDomain}".`;
  }
  if (code === 'auth/popup-blocked' || raw.includes('auth/popup-blocked')) {
    return 'Jendela popup Google diblokir oleh peramban. Izinkan popup untuk situs ini atau coba klik ulang.';
  }
  if (code === 'auth/popup-closed-by-user' || raw.includes('auth/popup-closed-by-user')) {
    return 'Popup login Google ditutup sebelum proses selesai.';
  }
  if (code === 'auth/network-request-failed' || raw.includes('network-request-failed')) {
    return 'Gagal menghubungi server autentikasi Google/Firebase. Periksa koneksi internet Anda.';
  }
  if (raw.toLowerCase().includes('the client is offline')) {
    return `Klien Firestore (${diag.projectId}) tidak dapat menjangkau server cloud. Periksa koneksi internet atau konfigurasi domain.`;
  }
  return raw || fallback;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<{
  connected: boolean;
  latencyMs: number;
  offline: boolean;
  error?: string;
}> {
  const started = performance.now();
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return {
      connected: true,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      offline: false,
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const isOffline = msg.toLowerCase().includes('the client is offline');
    if (isOffline) {
      console.error('Please check your Firebase configuration.');
    }
    return {
      connected: false,
      latencyMs: Math.max(1, Math.round(performance.now() - started)),
      offline: isOffline,
      error: msg,
    };
  }
}

// Startup connection validation
if (typeof window !== 'undefined') {
  void testFirestoreConnection();
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithFirebaseGoogle(): Promise<User> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (err: any) {
    const code = String(err?.code || '');
    if (code === 'auth/popup-blocked') {
      await signInWithRedirect(auth, googleProvider);
      throw new Error('Popup diblokir, mengalihkan ke halaman login Google...');
    }
    throw err;
  }
}

export async function consumeFirebaseRedirectResult(): Promise<User | null> {
  try {
    const res = await getRedirectResult(auth);
    return res?.user ?? null;
  } catch {
    return null;
  }
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function subscribeFirebaseAuth(callback: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, callback);
}
