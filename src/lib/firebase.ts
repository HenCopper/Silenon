import { initializeApp, getApps, getApp } from 'firebase/app';
import { 
  getAuth, 
  signInWithPopup, 
  signInAnonymously,
  signOut, 
  GoogleAuthProvider,
  onAuthStateChanged,
  User as FirebaseUser
} from 'firebase/auth';
import { 
  getFirestore, 
  doc, 
  getDoc, 
  setDoc, 
  deleteDoc,
  writeBatch
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  UserAccount,
  UserStatistics,
  SRSItem,
  UserAnswerRecord,
  UserBookmark,
  QuestionDatabase,
  Question,
} from '../types/question';
import { EncryptedVaultBlob } from './cryptoVault';
import { recordAppHealthIssue } from './debugMonitor';
import {
  MergeableStudyProgress,
  mergeAnswersDeterministic,
  mergeBookmarksDeterministic,
  mergeCloudDatabasesWithLocal,
  mergeSRSItemsDeterministic,
  mergeStatisticsDeterministic,
  mergeStudyProgressDeterministic,
} from './syncMerge';

export {
  mergeAnswersDeterministic,
  mergeBookmarksDeterministic,
  mergeCloudDatabasesWithLocal,
  mergeSRSItemsDeterministic,
  mergeStatisticsDeterministic,
  mergeStudyProgressDeterministic,
};
export type { MergeableStudyProgress };

// 1. Initialize Firebase App and Services
const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

/* CRITICAL: The app will break without firebaseConfig.firestoreDatabaseId */
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export { onAuthStateChanged };
export type { FirebaseUser };

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

// 2. Error Handling adhering to the ABAC / Firestore specification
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

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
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

// 4. Map Firebase Auth Errors to User-Friendly Portuguese Messages
export function getFriendlyAuthErrorMessage(error: unknown): string {
  if (!error) return 'Erro desconhecido durante a autenticação.';
  
  const errCode = (error as { code?: string })?.code || '';
  const errMsg = error instanceof Error ? error.message : String(error);

  switch (errCode) {
    case 'auth/popup-closed-by-user':
      return 'O login foi cancelado antes de ser concluído. Você pode tentar novamente a qualquer momento.';
    case 'auth/popup-blocked':
      return 'A janela de autenticação foi bloqueada pelo navegador. Permita popups para este site para fazer login com o Google.';
    case 'auth/cancelled-popup-request':
      return 'A solicitação de login anterior foi cancelada.';
    case 'auth/network-request-failed':
      return 'Falha de conexão com a internet. Verifique sua rede e tente novamente.';
    case 'auth/account-exists-with-different-credential':
      return 'Já existe uma conta associada a este e-mail com outro método de login.';
    case 'auth/user-disabled':
      return 'Esta conta de usuário foi desativada pelo administrador.';
    case 'auth/operation-not-allowed':
      return 'O login com Google não está habilitado no projeto de autenticação.';
    case 'auth/unauthorized-domain':
      return 'O domínio atual não está autorizado para autenticação no Firebase. Configure o domínio no Console do Firebase.';
    default:
      if (errMsg.toLowerCase().includes('network') || errMsg.toLowerCase().includes('offline')) {
        return 'Falha de conexão com a internet. Verifique sua rede e tente novamente.';
      }
      return `Falha ao autenticar com o Google (${errCode || errMsg}). Tente novamente.`;
  }
}

// 5. Firebase Auth Helpers
export function isGoogleFirebaseUser(user: FirebaseUser | null | undefined): user is FirebaseUser {
  return Boolean(user && !user.isAnonymous);
}

let pendingAnonymousAuthPromise: Promise<FirebaseUser | null> | null = null;
let anonymousAuthUnavailable = false;

/**
 * Ensures there is an authenticated Firebase Auth session (Google or Anonymous)
 * so telemetry writes satisfy request.auth != null for 100% of users.
 * Waits for initial auth state hydration first so persisted Google sessions are never overwritten.
 * Fails silently when offline or if Anonymous Auth is disabled, falling back to the local queue.
 */
export async function ensureTelemetryAnonymousAuth(): Promise<FirebaseUser | null> {
  if (auth.currentUser) {
    return auth.currentUser;
  }
  if (anonymousAuthUnavailable) {
    return null;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return null;
  }
  if (pendingAnonymousAuthPromise) {
    return pendingAnonymousAuthPromise;
  }

  pendingAnonymousAuthPromise = (async () => {
    try {
      if (typeof auth.authStateReady === 'function') {
        await auth.authStateReady();
      }
      if (auth.currentUser) {
        return auth.currentUser;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return null;
      }
      const credential = await signInAnonymously(auth);
      return credential.user || auth.currentUser || null;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
        anonymousAuthUnavailable = true;
      }
      return auth.currentUser || null;
    } finally {
      pendingAnonymousAuthPromise = null;
    }
  })();

  return pendingAnonymousAuthPromise;
}

export async function signInWithGoogleReal(): Promise<FirebaseUser> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutReal(): Promise<void> {
  await signOut(auth);
}

// 6. Firestore Synchronization Helpers
const MAX_PROGRESS_SINGLE_DOC_CHARS = 650_000;
const MAX_PROGRESS_CHUNK_CHARS = 650_000;
const MAX_BATCH_WRITE_OPS = 500;

export interface SyncedCloudData {
  account: Partial<UserAccount>;
  stats?: UserStatistics;
  srsItems?: Record<number, SRSItem>;
  answers?: Record<number, UserAnswerRecord[]>;
  bookmarks?: Record<number, UserBookmark>;
  lastSyncedAt?: string;
}

interface PartitionedProgressPayload {
  stats?: UserStatistics;
  srsItems?: Record<number, SRSItem>;
  answers?: Record<number, UserAnswerRecord[]>;
  bookmarks?: Record<number, UserBookmark>;
}

interface LoadedProgressSnapshot {
  progress: MergeableStudyProgress;
  lastSyncedAt?: string;
  previousChunkCount: number;
  hasLegacyProgressDoc: boolean;
}

interface LegacySyncProgressDoc {
  userId?: string;
  stats?: UserStatistics;
  srsItemsJson?: string;
  answersJson?: string;
  bookmarksJson?: string;
  lastSyncedAt?: string;
}

interface ProgressIndexDoc {
  userId?: string;
  lastSyncedAt?: string;
  totalChunks?: number;
  stats?: UserStatistics;
}

interface ProgressChunkDoc {
  userId?: string;
  lastSyncedAt?: string;
  chunkIndex?: number;
  totalChunks?: number;
  payload?: string;
}

interface DatabasesIndexDoc {
  userId?: string;
  lastSyncedAt?: string;
  databaseIds?: unknown[];
  deletedDatabaseIds?: unknown[];
  chunkCounts?: Record<string, number>;
}

interface DatabaseChunkDoc {
  userId?: string;
  lastSyncedAt?: string;
  dbId?: string;
  safeId?: string;
  chunkIndex?: number;
  totalChunks?: number;
  payload?: string;
}

interface EncryptedKeysRawDoc {
  userId?: unknown;
  lastSyncedAt?: unknown;
  saltB64?: unknown;
  ivB64?: unknown;
  cipherB64?: unknown;
}

function parseCloudJson<T extends object>(raw: string, fieldLabel: string): T | undefined {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as T;
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[Firebase] Malformed JSON in ${fieldLabel}:`, err);
    recordAppHealthIssue('storage', `JSON corrompido na nuvem (${fieldLabel}): ${msg}`);
  }
  return undefined;
}

function parseLegacyProgressDoc(syncData: LegacySyncProgressDoc): MergeableStudyProgress {
  const srsItems =
    typeof syncData.srsItemsJson === 'string' && syncData.srsItemsJson
      ? parseCloudJson<Record<number, SRSItem>>(syncData.srsItemsJson, 'sync/progress.srsItemsJson')
      : undefined;

  const answers =
    typeof syncData.answersJson === 'string' && syncData.answersJson
      ? parseCloudJson<Record<number, UserAnswerRecord[]>>(syncData.answersJson, 'sync/progress.answersJson')
      : undefined;

  const bookmarks =
    typeof syncData.bookmarksJson === 'string' && syncData.bookmarksJson
      ? parseCloudJson<Record<number, UserBookmark>>(syncData.bookmarksJson, 'sync/progress.bookmarksJson')
      : undefined;

  const stats =
    syncData.stats && typeof syncData.stats === 'object'
      ? syncData.stats
      : undefined;

  return {
    stats,
    srsItems,
    answers,
    bookmarks,
  };
}

async function loadProgressSnapshotFromFirestore(
  userId: string
): Promise<LoadedProgressSnapshot | null> {
  const indexDocPath = `users/${userId}/sync/progress_index`;
  const legacyDocPath = `users/${userId}/sync/progress`;

  let indexData: ProgressIndexDoc | null = null;
  let legacyData: LegacySyncProgressDoc | null = null;

  const [indexResult, legacyResult] = await Promise.all([
    getDoc(doc(db, 'users', userId, 'sync', 'progress_index')).catch((error: unknown) => {
      handleFirestoreError(error, OperationType.GET, indexDocPath);
    }),
    getDoc(doc(db, 'users', userId, 'sync', 'progress')).catch((error: unknown) => {
      handleFirestoreError(error, OperationType.GET, legacyDocPath);
    }),
  ]);

  if (indexResult && indexResult.exists()) {
    indexData = indexResult.data() as ProgressIndexDoc;
  }
  if (legacyResult && legacyResult.exists()) {
    legacyData = legacyResult.data() as LegacySyncProgressDoc;
  }

  if (!indexData && !legacyData) {
    return null;
  }

  let partitionedProgress: MergeableStudyProgress | null = null;
  let previousChunkCount = 0;

  if (indexData) {
    const totalChunks = Number(indexData.totalChunks);
    if (Number.isInteger(totalChunks) && totalChunks > 0) {
      previousChunkCount = totalChunks;
      const chunkSnaps = await Promise.all(
        Array.from({ length: totalChunks }, (_, chunkIdx) => {
          const chunkDocId = `progress_chunk_${chunkIdx}`;
          const chunkPath = `users/${userId}/sync/${chunkDocId}`;
          return getDoc(doc(db, 'users', userId, 'sync', chunkDocId)).catch((error) => {
            handleFirestoreError(error, OperationType.GET, chunkPath);
          });
        })
      );

      const rawChunks: string[] = [];
      let allChunksPresent = true;
      for (const snap of chunkSnaps) {
        if (!snap || !snap.exists()) {
          allChunksPresent = false;
          break;
        }
        const chunkData = snap.data() as ProgressChunkDoc;
        rawChunks.push(typeof chunkData.payload === 'string' ? chunkData.payload : '');
      }

      if (allChunksPresent && rawChunks.length === totalChunks) {
        try {
          const parsed = JSON.parse(rawChunks.join('')) as PartitionedProgressPayload;
          partitionedProgress = {
            stats:
              parsed?.stats && typeof parsed.stats === 'object'
                ? parsed.stats
                : indexData.stats && typeof indexData.stats === 'object'
                  ? indexData.stats
                  : undefined,
            srsItems:
              parsed?.srsItems && typeof parsed.srsItems === 'object'
                ? parsed.srsItems
                : undefined,
            answers:
              parsed?.answers && typeof parsed.answers === 'object'
                ? parsed.answers
                : undefined,
            bookmarks:
              parsed?.bookmarks && typeof parsed.bookmarks === 'object'
                ? parsed.bookmarks
                : undefined,
          };
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn('[Firebase] Failed to reconstruct partitioned progress payload:', err);
          recordAppHealthIssue('storage', `Falha ao reconstruir progresso particionado na nuvem: ${msg}`);
        }
      }
    }
  }

  const legacyProgress = legacyData ? parseLegacyProgressDoc(legacyData) : null;

  let resolvedProgress: MergeableStudyProgress;
  if (partitionedProgress && legacyProgress) {
    resolvedProgress = mergeStudyProgressDeterministic(partitionedProgress, legacyProgress);
  } else if (partitionedProgress) {
    resolvedProgress = partitionedProgress;
  } else if (legacyProgress) {
    resolvedProgress = legacyProgress;
  } else {
    resolvedProgress = {};
  }

  const indexTs = typeof indexData?.lastSyncedAt === 'string' ? indexData.lastSyncedAt : '';
  const legacyTs = typeof legacyData?.lastSyncedAt === 'string' ? legacyData.lastSyncedAt : '';
  const lastSyncedAt = indexTs >= legacyTs ? indexTs || legacyTs || undefined : legacyTs || undefined;

  return {
    progress: resolvedProgress,
    lastSyncedAt,
    previousChunkCount,
    hasLegacyProgressDoc: Boolean(legacyData),
  };
}

/**
 * Saves or updates the user profile and study progress in Firestore.
 * Deterministically merges with remote progress before writing and automatically partitions
 * large payloads (> 650,000 chars) into progress_chunk_<n> + progress_index to avoid the 1 MiB doc limit.
 */
export async function syncUserDataToFirestore(
  user: FirebaseUser,
  currentAccount: UserAccount,
  studyData?: {
    stats?: UserStatistics;
    srsItems?: Record<number, SRSItem>;
    answers?: Record<number, UserAnswerRecord[]>;
    bookmarks?: Record<number, UserBookmark>;
  }
): Promise<{
  success: boolean;
  lastSyncedAt: string;
  mergedProgress?: {
    stats?: UserStatistics;
    srsItems: Record<number, SRSItem>;
    answers: Record<number, UserAnswerRecord[]>;
    bookmarks: Record<number, UserBookmark>;
  };
}> {
  const userId = user.uid;
  const userDocPath = `users/${userId}`;
  const syncDocPath = `users/${userId}/sync/progress`;
  const progressIndexPath = `users/${userId}/sync/progress_index`;
  const timestamp = new Date().toISOString();

  // 1. Prepare profile payload conforming strictly to UserProfile schema in blueprint
  const userProfilePayload = {
    userId,
    name: (user.displayName || currentAccount.name || 'Estudante').slice(0, 100),
    email: (user.email || currentAccount.email || '').slice(0, 150),
    avatar: (user.photoURL || currentAccount.avatar || '🎯').slice(0, 500),
    targetExam: (currentAccount.targetExam || '').slice(0, 100),
    targetRole: (currentAccount.targetRole || '').slice(0, 100),
    dailyGoalQuestions: Math.max(1, Math.min(1000, currentAccount.dailyGoalQuestions || 30)),
    experienceLevel: currentAccount.experienceLevel || 'intermediario',
    isCloudSyncEnabled: true,
    provider: 'google',
    createdAt: currentAccount.createdAt || timestamp,
    updatedAt: timestamp,
  };

  try {
    await setDoc(doc(db, 'users', userId), userProfilePayload, { merge: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userDocPath);
  }

  let mergedProgressResult:
    | {
        stats?: UserStatistics;
        srsItems: Record<number, SRSItem>;
        answers: Record<number, UserAnswerRecord[]>;
        bookmarks: Record<number, UserBookmark>;
      }
    | undefined;

  // 2. Save study data progress to subcollection with deterministic merge and safe partitioning
  if (studyData) {
    let remoteSnapshot: LoadedProgressSnapshot | null = null;
    try {
      remoteSnapshot = await loadProgressSnapshotFromFirestore(userId);
    } catch (err: unknown) {
      // Non-fatal if remote progress doesn't exist yet or could not be read
      console.warn('[Firebase] Could not read remote progress snapshot before merge:', err);
      remoteSnapshot = null;
    }

    const merged = remoteSnapshot
      ? mergeStudyProgressDeterministic(studyData, remoteSnapshot.progress)
      : mergeStudyProgressDeterministic(studyData, {});
    mergedProgressResult = merged;

    const srsItemsJson = JSON.stringify(merged.srsItems || {});
    const answersJson = JSON.stringify(merged.answers || {});
    const bookmarksJson = JSON.stringify(merged.bookmarks || {});
    const statsJsonLen = merged.stats ? JSON.stringify(merged.stats).length : 0;
    const estimatedSingleDocChars =
      srsItemsJson.length + answersJson.length + bookmarksJson.length + statsJsonLen;

    const previousChunkCount = remoteSnapshot?.previousChunkCount || 0;
    const hasLegacyProgressDoc = Boolean(remoteSnapshot?.hasLegacyProgressDoc);

    if (estimatedSingleDocChars <= MAX_PROGRESS_SINGLE_DOC_CHARS) {
      const syncPayload: Record<string, unknown> = {
        userId,
        srsItemsJson,
        answersJson,
        bookmarksJson,
        lastSyncedAt: timestamp,
        ...(merged.stats ? { stats: merged.stats } : {}),
      };

      try {
        await setDoc(doc(db, 'users', userId, 'sync', 'progress'), syncPayload);
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, syncDocPath);
      }

      // Clean up previous partitioned docs if progress shrank back into single-doc threshold
      if (previousChunkCount > 0) {
        const cleanupDocIds = [
          'progress_index',
          ...Array.from({ length: previousChunkCount }, (_, idx) => `progress_chunk_${idx}`),
        ];
        for (let i = 0; i < cleanupDocIds.length; i += MAX_BATCH_WRITE_OPS) {
          const slice = cleanupDocIds.slice(i, i + MAX_BATCH_WRITE_OPS);
          const batch = writeBatch(db);
          for (const docId of slice) {
            batch.delete(doc(db, 'users', userId, 'sync', docId));
          }
          try {
            await batch.commit();
          } catch (cleanupErr: unknown) {
            console.warn('[Firebase] Non-fatal error cleaning up previous partitioned progress docs:', cleanupErr);
          }
        }
      }
    } else {
      const envelope: PartitionedProgressPayload = {
        ...(merged.stats ? { stats: merged.stats } : {}),
        srsItems: merged.srsItems,
        answers: merged.answers,
        bookmarks: merged.bookmarks,
      };
      const serialized = JSON.stringify(envelope);
      const totalChunks = Math.max(1, Math.ceil(serialized.length / MAX_PROGRESS_CHUNK_CHARS));

      const writeOps: Array<{ docId: string; data: Record<string, unknown> }> = [];
      for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
        writeOps.push({
          docId: `progress_chunk_${chunkIdx}`,
          data: {
            userId,
            lastSyncedAt: timestamp,
            chunkIndex: chunkIdx,
            totalChunks,
            payload: serialized.slice(
              chunkIdx * MAX_PROGRESS_CHUNK_CHARS,
              (chunkIdx + 1) * MAX_PROGRESS_CHUNK_CHARS
            ),
          },
        });
      }

      writeOps.push({
        docId: 'progress_index',
        data: {
          userId,
          lastSyncedAt: timestamp,
          totalChunks,
          ...(merged.stats ? { stats: merged.stats } : {}),
        },
      });

      for (let i = 0; i < writeOps.length; i += MAX_BATCH_WRITE_OPS) {
        const slice = writeOps.slice(i, i + MAX_BATCH_WRITE_OPS);
        const batch = writeBatch(db);
        for (const op of slice) {
          batch.set(doc(db, 'users', userId, 'sync', op.docId), op.data);
        }
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, progressIndexPath);
        }
      }

      // Clean up stale extra chunks and legacy single-doc progress after partitioned commit succeeds
      const deleteDocIds: string[] = [];
      for (let idx = totalChunks; idx < previousChunkCount; idx++) {
        deleteDocIds.push(`progress_chunk_${idx}`);
      }
      if (hasLegacyProgressDoc) {
        deleteDocIds.push('progress');
      }

      for (let i = 0; i < deleteDocIds.length; i += MAX_BATCH_WRITE_OPS) {
        const slice = deleteDocIds.slice(i, i + MAX_BATCH_WRITE_OPS);
        const batch = writeBatch(db);
        for (const docId of slice) {
          batch.delete(doc(db, 'users', userId, 'sync', docId));
        }
        try {
          await batch.commit();
        } catch (cleanupErr: unknown) {
          console.warn('[Firebase] Non-fatal error cleaning up stale progress chunks:', cleanupErr);
        }
      }
    }
  }

  return {
    success: true,
    lastSyncedAt: timestamp,
    ...(mergedProgressResult ? { mergedProgress: mergedProgressResult } : {}),
  };
}

/**
 * Loads cloud data from Firestore for the given user ID,
 * transparently supporting both the partitioned format (progress_index + progress_chunk_<n>)
 * and the legacy single-document format (sync/progress).
 */
export async function loadUserDataFromFirestore(userId: string): Promise<SyncedCloudData | null> {
  const userDocPath = `users/${userId}`;

  let profileData: Partial<UserAccount> | null = null;
  try {
    const profileSnap = await getDoc(doc(db, 'users', userId));
    if (profileSnap.exists()) {
      profileData = profileSnap.data() as Partial<UserAccount>;
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userDocPath);
  }

  const progressSnapshot = await loadProgressSnapshotFromFirestore(userId);

  if (!profileData && !progressSnapshot) {
    return null;
  }

  return {
    account: profileData || {},
    stats: progressSnapshot?.progress.stats,
    srsItems: progressSnapshot?.progress.srsItems,
    answers: progressSnapshot?.progress.answers,
    bookmarks: progressSnapshot?.progress.bookmarks,
    lastSyncedAt: progressSnapshot?.lastSyncedAt || profileData?.lastLoginAt,
  };
}

// 7. Question Databases Cloud Synchronization (Chunked <= 650,000 chars per Firestore doc)
const MAX_DB_CHUNK_CHARS = 650_000;
const MAX_INLINE_DATA_URI_LENGTH = 2048;
const syncedDatabaseSignatureCache = new Map<string, string>();

function computeFastDbSignature(serialized: string, totalChunks: number): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < serialized.length; i++) {
    const ch = serialized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ ((ch << 5) | (ch >>> 3)), 0x85ebca6b);
  }
  return `${totalChunks}:${serialized.length}:${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

export function toFirestoreSafeId(rawId: string): string {
  const cleaned = String(rawId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 80);
  return cleaned || 'db_default';
}

function stripHeavyInlineDataUrlsFromQuestion(q: Question): Question {
  const isHeavyDataUri = (url?: string) =>
    typeof url === 'string' && url.startsWith('data:') && url.length > MAX_INLINE_DATA_URI_LENGTH;

  const cleanMedia = Array.isArray(q.media)
    ? q.media.filter((m) => m && !isHeavyDataUri(m.url))
    : q.media;

  const cleanOptions = Array.isArray(q.options)
    ? q.options.map((opt) => {
        const nextOpt = { ...opt };
        if (isHeavyDataUri(nextOpt.media_url)) {
          delete nextOpt.media_url;
        }
        if (Array.isArray(nextOpt.media)) {
          nextOpt.media = nextOpt.media.filter((m) => m && !isHeavyDataUri(m.url));
        }
        return nextOpt;
      })
    : q.options;

  const cleanResolution = q.resolution
    ? {
        ...q.resolution,
        ...(Array.isArray(q.resolution.media)
          ? {
              media: q.resolution.media.filter((m) => m && !isHeavyDataUri(m.url)),
            }
          : {}),
      }
    : q.resolution;

  return {
    ...q,
    ...(cleanMedia !== undefined ? { media: cleanMedia } : {}),
    options: cleanOptions,
    resolution: cleanResolution,
  };
}

export async function syncDatabasesToFirestore(
  userId: string,
  databases: QuestionDatabase[],
  deletedDatabaseIds?: string[]
): Promise<{ lastSyncedAt: string; syncedCount: number }> {
  if (!userId) {
    throw new Error('Usuário não autenticado para sincronizar bancos.');
  }

  const timestamp = new Date().toISOString();
  const indexDocPath = `users/${userId}/sync/databases_index`;

  // Read previous index to clean up stale chunk documents if needed
  let previousChunkCounts: Record<string, number> = {};
  let previousDatabaseIds: string[] = [];
  try {
    const prevSnap = await getDoc(doc(db, 'users', userId, 'sync', 'databases_index'));
    if (prevSnap.exists()) {
      const prevData = prevSnap.data() as DatabasesIndexDoc;
      if (Array.isArray(prevData?.databaseIds)) {
        previousDatabaseIds = prevData.databaseIds.filter((id: unknown): id is string => typeof id === 'string');
      }
      if (prevData?.chunkCounts && typeof prevData.chunkCounts === 'object') {
        previousChunkCounts = prevData.chunkCounts;
      }
    }
  } catch (err: unknown) {
    console.warn('[Firebase] Could not read previous databases_index before sync:', err);
  }

  const databaseIds: string[] = [];
  const chunkCounts: Record<string, number> = {};
  const usedSafeIds = new Set<string>();
  const pendingSignatures = new Map<string, string>();

  type BatchWriteOp =
    | { type: 'set'; docId: string; data: Record<string, unknown> }
    | { type: 'delete'; docId: string };

  const chunkWriteOps: BatchWriteOp[] = [];

  for (const database of databases) {
    if (!database || !Array.isArray(database.questions)) continue;

    let safeId = toFirestoreSafeId(database.id);
    if (usedSafeIds.has(safeId)) {
      safeId = `${safeId.slice(0, 70)}_${usedSafeIds.size + 1}`;
    }
    usedSafeIds.add(safeId);

    const sanitizedDb: QuestionDatabase = {
      ...database,
      questions: database.questions.map(stripHeavyInlineDataUrlsFromQuestion),
    };

    const serialized = JSON.stringify(sanitizedDb);
    const totalChunks = Math.max(1, Math.ceil(serialized.length / MAX_DB_CHUNK_CHARS));
    const cacheKey = `${userId}::${safeId}`;
    const signature = computeFastDbSignature(serialized, totalChunks);
    const alreadySyncedRemotely =
      syncedDatabaseSignatureCache.get(cacheKey) === signature &&
      previousDatabaseIds.includes(safeId) &&
      Number(previousChunkCounts[safeId]) === totalChunks;

    if (!alreadySyncedRemotely) {
      for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
        const chunkPayload = serialized.slice(
          chunkIdx * MAX_DB_CHUNK_CHARS,
          (chunkIdx + 1) * MAX_DB_CHUNK_CHARS
        );
        const chunkDocId = `db_${safeId}_${chunkIdx}`;

        chunkWriteOps.push({
          type: 'set',
          docId: chunkDocId,
          data: {
            userId,
            lastSyncedAt: timestamp,
            dbId: String(database.id || safeId).slice(0, 128),
            safeId,
            chunkIndex: chunkIdx,
            totalChunks,
            payload: chunkPayload,
          },
        });
      }
    }

    pendingSignatures.set(cacheKey, signature);
    databaseIds.push(safeId);
    chunkCounts[safeId] = totalChunks;
  }

  const activeRawIds = new Set(
    databases
      .filter((d) => d && typeof d.id === 'string')
      .map((d) => d.id.trim())
  );
  const normalizedDeletedIds = Array.isArray(deletedDatabaseIds)
    ? Array.from(
        new Set(
          deletedDatabaseIds
            .map((id) => String(id || '').trim())
            .filter((id) => id.length > 0 && !activeRawIds.has(id))
        )
      ).slice(-200)
    : [];

  // Queue cleanup of removed database chunks or extra chunks from shrunken databases
  const deleteOps: BatchWriteOp[] = [];
  for (const prevSafeId of previousDatabaseIds) {
    const prevCount = Number(previousChunkCounts[prevSafeId]) || 1;
    const currentCount = usedSafeIds.has(prevSafeId) ? chunkCounts[prevSafeId] || 0 : 0;
    for (let idx = currentCount; idx < prevCount; idx++) {
      deleteOps.push({
        type: 'delete',
        docId: `db_${prevSafeId}_${idx}`,
      });
    }
  }

  // 1. Commit ALL chunk documents first so databases_index never references incomplete chunks
  const MAX_BATCH_OPS = 500;
  for (let i = 0; i < chunkWriteOps.length; i += MAX_BATCH_OPS) {
    const slice = chunkWriteOps.slice(i, i + MAX_BATCH_OPS);
    const batch = writeBatch(db);
    for (const op of slice) {
      const ref = doc(db, 'users', userId, 'sync', op.docId);
      if (op.type === 'set') {
        batch.set(ref, op.data);
      } else {
        batch.delete(ref);
      }
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, indexDocPath);
    }
  }

  // 2. Commit databases_index only after all chunk batches have committed cleanly
  try {
    await setDoc(doc(db, 'users', userId, 'sync', 'databases_index'), {
      userId,
      lastSyncedAt: timestamp,
      databaseIds,
      ...(normalizedDeletedIds.length > 0 ? { deletedDatabaseIds: normalizedDeletedIds } : {}),
      chunkCounts,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, indexDocPath);
  }

  // Update session signature cache only after index + chunks succeeded
  for (const [cacheKey, sig] of pendingSignatures.entries()) {
    syncedDatabaseSignatureCache.set(cacheKey, sig);
  }
  for (const prevSafeId of previousDatabaseIds) {
    if (!usedSafeIds.has(prevSafeId)) {
      syncedDatabaseSignatureCache.delete(`${userId}::${prevSafeId}`);
    }
  }

  // 3. Clean up stale chunks asynchronously without failing the sync
  for (let i = 0; i < deleteOps.length; i += MAX_BATCH_OPS) {
    const slice = deleteOps.slice(i, i + MAX_BATCH_OPS);
    const batch = writeBatch(db);
    for (const op of slice) {
      batch.delete(doc(db, 'users', userId, 'sync', op.docId));
    }
    try {
      await batch.commit();
    } catch (cleanupErr: unknown) {
      console.warn('[Firebase] Non-fatal error cleaning up stale database chunks:', cleanupErr);
    }
  }

  return { lastSyncedAt: timestamp, syncedCount: databaseIds.length };
}

export async function loadDatabasesSnapshotFromFirestore(
  userId: string
): Promise<{ databases: QuestionDatabase[]; deletedDatabaseIds: string[] }> {
  if (!userId) return { databases: [], deletedDatabaseIds: [] };

  const indexDocPath = `users/${userId}/sync/databases_index`;
  let indexData: DatabasesIndexDoc | null = null;

  try {
    const indexSnap = await getDoc(doc(db, 'users', userId, 'sync', 'databases_index'));
    if (!indexSnap.exists()) {
      return { databases: [], deletedDatabaseIds: [] };
    }
    indexData = indexSnap.data() as DatabasesIndexDoc;
  } catch (error: unknown) {
    handleFirestoreError(error, OperationType.GET, indexDocPath);
  }

  const deletedDatabaseIds: string[] = Array.isArray(indexData?.deletedDatabaseIds)
    ? indexData.deletedDatabaseIds.filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];

  const safeIds: string[] = Array.isArray(indexData?.databaseIds)
    ? indexData.databaseIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0)
    : [];

  if (safeIds.length === 0) {
    return { databases: [], deletedDatabaseIds };
  }

  const fetchChunkData = async (chunkDocId: string): Promise<DatabaseChunkDoc | null> => {
    const chunkDocPath = `users/${userId}/sync/${chunkDocId}`;
    try {
      const snap = await getDoc(doc(db, 'users', userId, 'sync', chunkDocId));
      return snap.exists() ? (snap.data() as DatabaseChunkDoc) : null;
    } catch (error: unknown) {
      handleFirestoreError(error, OperationType.GET, chunkDocPath);
    }
  };

  const results = await Promise.all(
    safeIds.map(async (safeId): Promise<QuestionDatabase | null> => {
      const cleanSafeId = toFirestoreSafeId(safeId);
      const indexedChunkCount = Number(indexData?.chunkCounts?.[cleanSafeId]);

      let chunks: string[] = [];

      if (Number.isInteger(indexedChunkCount) && indexedChunkCount > 0) {
        const chunkPayloads = await Promise.all(
          Array.from({ length: indexedChunkCount }, (_, chunkIdx) =>
            fetchChunkData(`db_${cleanSafeId}_${chunkIdx}`)
          )
        );
        const firstChunkData = chunkPayloads[0];
        if (!firstChunkData) return null;

        const declaredTotal = Math.max(
          indexedChunkCount,
          Number(firstChunkData.totalChunks || indexedChunkCount)
        );
        chunks = chunkPayloads.map((data) => String(data?.payload || ''));

        if (declaredTotal > indexedChunkCount) {
          const extraChunks = await Promise.all(
            Array.from({ length: declaredTotal - indexedChunkCount }, (_, offset) =>
              fetchChunkData(`db_${cleanSafeId}_${indexedChunkCount + offset}`)
            )
          );
          for (const extra of extraChunks) {
            if (extra) chunks.push(String(extra.payload || ''));
          }
        }
      } else {
        const firstChunkData = await fetchChunkData(`db_${cleanSafeId}_0`);
        if (!firstChunkData) return null;

        const totalChunks = Math.max(1, Number(firstChunkData.totalChunks || 1));
        chunks = [String(firstChunkData.payload || '')];

        if (totalChunks > 1) {
          const remainingChunks = await Promise.all(
            Array.from({ length: totalChunks - 1 }, (_, offset) =>
              fetchChunkData(`db_${cleanSafeId}_${offset + 1}`)
            )
          );
          for (const chunkData of remainingChunks) {
            if (chunkData) chunks.push(String(chunkData.payload || ''));
          }
        }
      }

      try {
        const fullJson = chunks.join('');
        const parsed = JSON.parse(fullJson) as QuestionDatabase;
        if (parsed && typeof parsed.id === 'string' && Array.isArray(parsed.questions)) {
          return parsed;
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[Firebase] Falha ao reconstruir banco ${cleanSafeId}:`, err);
        recordAppHealthIssue('storage', `Falha ao reconstruir banco na nuvem (${cleanSafeId}): ${msg}`);
      }
      return null;
    })
  );

  return {
    databases: results.filter((item): item is QuestionDatabase => item !== null),
    deletedDatabaseIds,
  };
}

export async function loadDatabasesFromFirestore(userId: string): Promise<QuestionDatabase[]> {
  const snapshot = await loadDatabasesSnapshotFromFirestore(userId);
  return snapshot.databases;
}

// 8. Encrypted AI Keys Vault in Firestore (users/{userId}/sync/encrypted_keys)
export interface EncryptedKeysCloudPayload extends EncryptedVaultBlob {
  userId: string;
  lastSyncedAt: string;
}

export async function saveEncryptedKeysToFirestore(
  userId: string,
  vault: EncryptedVaultBlob
): Promise<{ lastSyncedAt: string }> {
  if (!userId) {
    throw new Error('Conecte sua Conta Google antes de salvar o cofre na nuvem.');
  }

  const docPath = `users/${userId}/sync/encrypted_keys`;
  const lastSyncedAt = new Date().toISOString();

  const payload: EncryptedKeysCloudPayload = {
    userId,
    lastSyncedAt,
    saltB64: vault.saltB64,
    ivB64: vault.ivB64,
    cipherB64: vault.cipherB64,
  };

  try {
    await setDoc(doc(db, 'users', userId, 'sync', 'encrypted_keys'), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, docPath);
  }

  return { lastSyncedAt };
}

export async function loadEncryptedKeysFromFirestore(
  userId: string
): Promise<EncryptedKeysCloudPayload | null> {
  if (!userId) return null;

  const docPath = `users/${userId}/sync/encrypted_keys`;
  try {
    const snap = await getDoc(doc(db, 'users', userId, 'sync', 'encrypted_keys'));
    if (!snap.exists()) return null;
    const data = snap.data() as EncryptedKeysRawDoc;
    if (
      typeof data.saltB64 === 'string' &&
      typeof data.ivB64 === 'string' &&
      typeof data.cipherB64 === 'string'
    ) {
      return {
        userId: String(data.userId || userId),
        lastSyncedAt: String(data.lastSyncedAt || ''),
        saltB64: data.saltB64,
        ivB64: data.ivB64,
        cipherB64: data.cipherB64,
      };
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, docPath);
  }
}
