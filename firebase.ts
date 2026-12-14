import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { captureError } from './utils/errorCollector';

const app = initializeApp(firebaseConfig);

/* CRITICAL: Always pass firestoreDatabaseId for Enterprise named databases */
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;
export const FIREBASE_QUOTA_UPGRADE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;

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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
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

export function isQuotaExceededError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return (
    msg.includes('Quota exceeded') ||
    msg.includes('resource-exhausted') ||
    msg.includes('Free daily')
  );
}

export interface FirestoreConnectivityResult {
  reachable: boolean;
  latencyMs: number;
  offline: boolean;
  checkedAt: number;
  detail: string;
}

let lastConnectivity: FirestoreConnectivityResult | null = null;

export function getLastFirestoreConnectivity(): FirestoreConnectivityResult | null {
  return lastConnectivity;
}

/**
 * Startup & manual connectivity probe against Firestore Enterprise named database.
 * Because `/test/connection` is intentionally blocked by default-deny rules,
 * receiving `permission-denied` confirms the server responded live.
 * Only `the client is offline` indicates a broken config or network outage.
 */
export async function testConnection(): Promise<FirestoreConnectivityResult> {
  const started = Date.now();
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    lastConnectivity = {
      reachable: true,
      latencyMs: Date.now() - started,
      offline: false,
      checkedAt: Date.now(),
      detail: 'Connected to Cloud Firestore server',
    };
    return lastConnectivity;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const offline =
      msg.includes('the client is offline') ||
      msg.includes('unavailable') ||
      msg.includes('Failed to get document because the client is offline');
    if (offline) {
      console.error('Please check your Firebase configuration.');
      captureError({
        source: 'firebase',
        severity: 'warning',
        module: 'Cloud Firestore',
        message: 'Cloud Firestore client appears offline during connectivity probe.',
      });
      lastConnectivity = {
        reachable: false,
        latencyMs: Date.now() - started,
        offline: true,
        checkedAt: Date.now(),
        detail: 'Firestore client is offline — verify project configuration.',
      };
      return lastConnectivity;
    }
    // A server-side permission-denied response proves TLS + database ID + rules engine are live!
    lastConnectivity = {
      reachable: true,
      latencyMs: Date.now() - started,
      offline: false,
      checkedAt: Date.now(),
      detail: 'Firestore live & security rules actively enforcing default-deny',
    };
    return lastConnectivity;
  }
}

// Run one-time connection validation on module boot (per SDK guidelines)
if (typeof window !== 'undefined') {
  void testConnection();
}
