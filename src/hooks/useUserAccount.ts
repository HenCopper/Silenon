import { useState, useEffect, useRef } from 'react';
import { 
  UserAccount, 
  UserStatistics, 
  SRSItem, 
  UserAnswerRecord, 
  UserBookmark,
  QuestionDatabase
} from '../types/question';
import { LocalStorageManager } from '../lib/storage';
import { hasAnyAIKey } from '../lib/aiOrchestrator';
import { 
  auth, 
  ensureTelemetryAnonymousAuth,
  isGoogleFirebaseUser,
  onAuthStateChanged, 
  syncUserDataToFirestore,
  syncDatabasesToFirestore,
  loadDatabasesSnapshotFromFirestore,
  mergeCloudDatabasesWithLocal,
  loadEncryptedKeysFromFirestore
} from '../lib/firebase';
import { registerTelemetryIdentityLink, upsertTelemetrySession } from '../lib/telemetry';

interface SyncDataPayload {
  stats: UserStatistics;
  srsItems: Record<number, SRSItem>;
  answers: Record<number, UserAnswerRecord[]>;
  bookmarks: Record<number, UserBookmark>;
  databases?: QuestionDatabase[];
  onDatabasesRestored?: (databases: QuestionDatabase[]) => void;
  onEncryptedVaultDetected?: () => void;
}

function computeDatabasesSyncSignature(
  databases: QuestionDatabase[],
  deletedIds: string[]
): string {
  const dbPart = [...databases]
    .map(
      (db) =>
        `${db.id}:${db.name || ''}:${db.filename || ''}:${db.catalog_version || ''}:${db.questions?.length || 0}:${db.created_at || 0}:${db.is_default ? '1' : '0'}`
    )
    .sort()
    .join('|');
  const delPart = [...deletedIds].sort().join(',');
  return `${dbPart}##${delPart}`;
}

export function useUserAccount(syncData?: SyncDataPayload) {
  const [userAccount, setUserAccount] = useState<UserAccount>(() => {
    return LocalStorageManager.getUserAccount();
  });
  const [firebaseUserEmail, setFirebaseUserEmail] = useState<string | null>(() => {
    return isGoogleFirebaseUser(auth.currentUser) ? auth.currentUser.email || null : null;
  });
  const [hydratedCloudUid, setHydratedCloudUid] = useState<string | null>(null);

  const hydratedUidRef = useRef<string | null>(null);
  const lastSyncedDbSignatureRef = useRef<string | null>(null);
  const lastAnonymousUidRef = useRef<string | undefined>(
    auth.currentUser?.isAnonymous ? auth.currentUser.uid : undefined
  );
  const callbacksRef = useRef<{
    onDatabasesRestored?: (databases: QuestionDatabase[]) => void;
    onEncryptedVaultDetected?: () => void;
  }>({});

  callbacksRef.current = {
    onDatabasesRestored: syncData?.onDatabasesRestored,
    onEncryptedVaultDetected: syncData?.onEncryptedVaultDetected,
  };

  // Firebase Auth state listener + initial cloud hydration for databases & encrypted keys vault
  useEffect(() => {
    let isMounted = true;
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!isMounted) return;
      const isGoogleUser = Boolean(firebaseUser && !firebaseUser.isAnonymous);
      setFirebaseUserEmail(isGoogleUser ? firebaseUser?.email || null : null);

      if (firebaseUser && !firebaseUser.isAnonymous) {
        const previousAnonymousUid = lastAnonymousUidRef.current;
        void registerTelemetryIdentityLink({
          googleUid: firebaseUser.uid,
          email: firebaseUser.email || '',
          previousAnonymousUid,
        });
        void upsertTelemetrySession({
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          displayName: firebaseUser.displayName || 'Estudante',
          provider: 'google',
          online: true,
        });

        setUserAccount((prev) => {
          if (prev.provider !== 'google' || prev.id !== firebaseUser.uid || prev.email !== firebaseUser.email) {
            const updated: UserAccount = {
              ...prev,
              id: firebaseUser.uid,
              name: prev.name || firebaseUser.displayName || 'Estudante',
              email: firebaseUser.email || prev.email || '',
              avatar: prev.avatar || firebaseUser.photoURL || '🎯',
              provider: 'google',
              isCloudSyncEnabled: true,
              lastLoginAt: new Date().toISOString(),
            };
            LocalStorageManager.saveUserAccount(updated);
            return updated;
          }
          return prev;
        });

        if (hydratedUidRef.current !== firebaseUser.uid) {
          hydratedUidRef.current = firebaseUser.uid;
          setHydratedCloudUid(null);

          // 1. Load & merge question banks from Firestore while respecting explicit deletions
          try {
            const { databases: cloudDbs, deletedDatabaseIds: cloudDeletedIds } =
              await loadDatabasesSnapshotFromFirestore(firebaseUser.uid);

            const localDeletedIds = LocalStorageManager.getDeletedDatabaseIds();
            const combinedDeletedIds = LocalStorageManager.saveDeletedDatabaseIds([
              ...localDeletedIds,
              ...cloudDeletedIds,
            ]);
            const cloudDeletedSet = new Set(cloudDeletedIds);

            const localDbs = LocalStorageManager.getDatabases();
            const filteredLocalDbs =
              cloudDeletedSet.size > 0
                ? localDbs.filter((dbItem) => !cloudDeletedSet.has(dbItem.id))
                : localDbs;

            if (cloudDbs.length > 0 || filteredLocalDbs.length !== localDbs.length) {
              const merged = mergeCloudDatabasesWithLocal(
                filteredLocalDbs,
                cloudDbs,
                combinedDeletedIds
              );
              LocalStorageManager.saveDatabases(merged);
              if (isMounted) {
                callbacksRef.current.onDatabasesRestored?.(merged);
              }
            }
            lastSyncedDbSignatureRef.current = computeDatabasesSyncSignature(
              cloudDbs,
              cloudDeletedIds
            );
          } catch (err) {
            console.warn('Could not load question databases from Firestore:', err);
          } finally {
            if (isMounted && auth.currentUser?.uid === firebaseUser.uid) {
              setHydratedCloudUid(firebaseUser.uid);
            }
          }

          // 2. If device has no local AI keys, check if an encrypted key vault exists in Firestore
          if (!hasAnyAIKey()) {
            try {
              const vault = await loadEncryptedKeysFromFirestore(firebaseUser.uid);
              if (vault && isMounted) {
                callbacksRef.current.onEncryptedVaultDetected?.();
              }
            } catch (err) {
              console.warn('Could not check encrypted AI keys vault in Firestore:', err);
            }
          }
        }
      } else if (firebaseUser && firebaseUser.isAnonymous) {
        lastAnonymousUidRef.current = firebaseUser.uid;
        hydratedUidRef.current = null;
        lastSyncedDbSignatureRef.current = null;
        setHydratedCloudUid(null);
        void upsertTelemetrySession({
          uid: firebaseUser.uid,
          provider: 'anonymous',
          online: true,
        });
      } else {
        hydratedUidRef.current = null;
        lastSyncedDbSignatureRef.current = null;
        setHydratedCloudUid(null);
        void ensureTelemetryAnonymousAuth().then((anonUser) => {
          if (!isMounted) return;
          if (anonUser && anonUser.isAnonymous) {
            lastAnonymousUidRef.current = anonUser.uid;
            void upsertTelemetrySession({
              uid: anonUser.uid,
              provider: 'anonymous',
              online: true,
            });
          } else if (!anonUser) {
            void upsertTelemetrySession({
              provider: 'local',
              online: true,
            });
          }
        });
      }
    });
    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  // Background debounce sync of study progress to Firestore when user is authenticated with Google
  const syncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    if (!syncData) return;
    const { stats, srsItems, answers, bookmarks } = syncData;

    if (
      isGoogleFirebaseUser(auth.currentUser) &&
      userAccount.provider === 'google' &&
      userAccount.isCloudSyncEnabled
    ) {
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
      syncTimeoutRef.current = setTimeout(() => {
        if (isGoogleFirebaseUser(auth.currentUser)) {
          syncUserDataToFirestore(auth.currentUser, userAccount, {
            stats,
            srsItems,
            answers,
            bookmarks,
          }).catch((err) => {
            console.warn('Background Firestore sync error:', err);
          });
        }
      }, 3000);
    }
    return () => {
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    };
  }, [
    userAccount, 
    syncData?.stats, 
    syncData?.srsItems, 
    syncData?.answers, 
    syncData?.bookmarks
  ]);

  // Background debounce sync of question databases to Firestore ONLY after initial cloud hydration finishes
  const dbSyncTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    const databases = syncData?.databases;
    if (!databases) return;

    const currentUid = isGoogleFirebaseUser(auth.currentUser) ? auth.currentUser.uid : null;
    if (
      currentUid &&
      hydratedCloudUid === currentUid &&
      userAccount.provider === 'google' &&
      userAccount.isCloudSyncEnabled
    ) {
      const deletedIds = LocalStorageManager.getDeletedDatabaseIds();
      const nextSignature = computeDatabasesSyncSignature(databases, deletedIds);
      if (lastSyncedDbSignatureRef.current === nextSignature) {
        return;
      }

      if (dbSyncTimeoutRef.current) clearTimeout(dbSyncTimeoutRef.current);
      dbSyncTimeoutRef.current = setTimeout(() => {
        if (isGoogleFirebaseUser(auth.currentUser) && auth.currentUser.uid === currentUid) {
          const freshDeletedIds = LocalStorageManager.getDeletedDatabaseIds();
          const freshSignature = computeDatabasesSyncSignature(databases, freshDeletedIds);
          if (lastSyncedDbSignatureRef.current === freshSignature) {
            return;
          }
          syncDatabasesToFirestore(currentUid, databases, freshDeletedIds)
            .then(() => {
              lastSyncedDbSignatureRef.current = freshSignature;
            })
            .catch((err) => {
              console.warn('Background Firestore databases sync error:', err);
            });
        }
      }, 2500);
    }
    return () => {
      if (dbSyncTimeoutRef.current) clearTimeout(dbSyncTimeoutRef.current);
    };
  }, [userAccount, syncData?.databases, hydratedCloudUid]);

  return {
    userAccount,
    setUserAccount,
    firebaseUserEmail,
  };
}
