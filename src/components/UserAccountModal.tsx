import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { 
  User, 
  X, 
  ShieldCheck, 
  Check, 
  Download, 
  Target, 
  HardDrive, 
  Flame, 
  Plus, 
  RefreshCw, 
  Trash2,
  Lock,
  AlertCircle,
  Loader2,
  ArrowLeftRight,
  Pencil,
  RotateCcw
} from 'lucide-react';
import { UserAccount, UserStatistics, SRSItem, UserBookmark, UserAnswerRecord, QuestionDatabase, ForeignLanguageOption } from '../types/question';
import { LocalStorageManager } from '../lib/storage';
import { checkStorageMetrics, requestPersistentStorage, StorageMetricsInfo } from '../lib/storageMetrics';
import { ConfirmModal } from './ConfirmModal';
import { HorizontalTabCarousel, HorizontalTabItem } from './ui/HorizontalTabCarousel';
import { DraggablePillSwitcher, PillSwitcherItem } from './DraggablePillSwitcher';
import { hasAnyAIKey } from '../lib/aiOrchestrator';
import { registerTelemetryIdentityLink, trackTelemetryEvent } from '../lib/telemetry';
import {
  isWelcomeOnboardingDone,
  markWelcomeOnboardingDone,
} from './WelcomeOnboardingModal';
import { 
  auth,
  isGoogleFirebaseUser,
  signInWithGoogleReal,
  signOutReal,
  syncUserDataToFirestore,
  loadUserDataFromFirestore,
  syncDatabasesToFirestore,
  loadDatabasesSnapshotFromFirestore,
  mergeCloudDatabasesWithLocal,
  loadEncryptedKeysFromFirestore,
  getFriendlyAuthErrorMessage
} from '../lib/firebase';

interface UserAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  account: UserAccount;
  onUpdateAccount: (updated: UserAccount) => void;
  stats: UserStatistics;
  onNavigateToMetrics?: () => void;
  onDatabasesUpdated?: (databases: QuestionDatabase[]) => void;
  onOpenBYOKModal?: () => void;
  onProfileChanged?: () => void;
  onResetProgress?: () => void;
}

const AVATAR_OPTIONS = ['🎯', '⚖️', '👮', '💼', '🩺', '📚', '🚀', '🦁', '🦉', '⚡'];

const FOREIGN_LANGUAGE_PILL_ITEMS: PillSwitcherItem<ForeignLanguageOption>[] = [
  {
    id: 'Inglês',
    label: 'Inglês',
    renderContent: () => <span className="truncate">Inglês</span>,
  },
  {
    id: 'Espanhol',
    label: 'Espanhol',
    renderContent: () => <span className="truncate">Espanhol</span>,
  },
];

type UserAccountTabId = 'profile' | 'storage' | 'profiles';
const ACCOUNT_TAB_IDS: UserAccountTabId[] = ['profile', 'storage', 'profiles'];

export const UserAccountModal: React.FC<UserAccountModalProps> = ({
  isOpen,
  onClose,
  account,
  onUpdateAccount,
  stats,
  onNavigateToMetrics,
  onDatabasesUpdated,
  onOpenBYOKModal,
  onProfileChanged,
  onResetProgress,
}) => {
  const [activeTab, setActiveTab] = useState<UserAccountTabId>('profile');
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorTitle, setAuthErrorTitle] = useState<string>('Falha na Autenticação');
  const [hasPendingCloudSync, setHasPendingCloudSync] = useState<boolean>(false);
  const [syncSuccessNotice, setSyncSuccessNotice] = useState<string | null>(null);

  // Storage telemetry
  const [storageInfo, setStorageInfo] = useState<StorageMetricsInfo | null>(null);
  const [isPersisting, setIsPersisting] = useState(false);
  const [persistSuccessMsg, setPersistSuccessMsg] = useState<string | null>(null);

  // Lifecycle refs for timers & async operations
  const isMountedRef = useRef(true);
  const syncNoticeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persistNoticeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSyncNoticeTimeout = () => {
    if (syncNoticeTimeoutRef.current !== null) {
      clearTimeout(syncNoticeTimeoutRef.current);
      syncNoticeTimeoutRef.current = null;
    }
  };

  const clearPersistNoticeTimeout = () => {
    if (persistNoticeTimeoutRef.current !== null) {
      clearTimeout(persistNoticeTimeoutRef.current);
      persistNoticeTimeoutRef.current = null;
    }
  };

  const scheduleSyncNotice = (message: string) => {
    clearSyncNoticeTimeout();
    setSyncSuccessNotice(message);
    syncNoticeTimeoutRef.current = setTimeout(() => {
      syncNoticeTimeoutRef.current = null;
      if (isMountedRef.current) {
        setSyncSuccessNotice(null);
      }
    }, 4000);
  };

  const schedulePersistNotice = (message: string) => {
    clearPersistNoticeTimeout();
    setPersistSuccessMsg(message);
    persistNoticeTimeoutRef.current = setTimeout(() => {
      persistNoticeTimeoutRef.current = null;
      if (isMountedRef.current) {
        setPersistSuccessMsg(null);
      }
    }, 4000);
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearSyncNoticeTimeout();
      clearPersistNoticeTimeout();
    };
  }, []);

  // Multi-profile & inline accordion edit state
  const [profiles, setProfiles] = useState<UserAccount[]>([]);
  const [newProfileName, setNewProfileName] = useState('');
  const [isCreatingProfile, setIsCreatingProfile] = useState(false);
  const [profileToDelete, setProfileToDelete] = useState<string | null>(null);
  const [showResetProgressConfirm, setShowResetProgressConfirm] = useState(false);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editAvatar, setEditAvatar] = useState('🎯');
  const [editTargetExam, setEditTargetExam] = useState('');
  const [editTargetRole, setEditTargetRole] = useState('');
  const [editDailyGoalQuestions, setEditDailyGoalQuestions] = useState(30);
  const [editExperienceLevel, setEditExperienceLevel] = useState<UserAccount['experienceLevel']>('intermediario');
  const [editForeignLanguage, setEditForeignLanguage] = useState<ForeignLanguageOption>('Inglês');
  const [editErrors, setEditErrors] = useState<{ name?: string; email?: string }>({});

  useEffect(() => {
    if (!isOpen) {
      clearSyncNoticeTimeout();
      clearPersistNoticeTimeout();
      return;
    }

    let isCancelled = false;

    setProfiles(LocalStorageManager.getUserProfiles());
    setEditingProfileId(null);
    setEditErrors({});
    setAuthError(null);
    setAuthErrorTitle('Falha na Autenticação');
    setHasPendingCloudSync(false);
    clearSyncNoticeTimeout();
    setSyncSuccessNotice(null);

    checkStorageMetrics().then((info) => {
      if (!isCancelled && isMountedRef.current) {
        setStorageInfo(info);
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        !profileToDelete &&
        !showResetProgressConfirm &&
        !isGoogleLoading &&
        !isSyncingCloud &&
        !isPersisting
      ) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, profileToDelete, showResetProgressConfirm, isGoogleLoading, isSyncingCloud, isPersisting, onClose]);

  if (!isOpen) return null;

  const populateEditFields = (target: UserAccount) => {
    setEditName(target.name);
    setEditEmail(target.email || '');
    setEditAvatar(target.avatar);
    setEditTargetExam(target.targetExam || '');
    setEditTargetRole(target.targetRole || '');
    setEditDailyGoalQuestions(target.dailyGoalQuestions);
    setEditExperienceLevel(target.experienceLevel);
    setEditForeignLanguage(target.foreign_language === 'Espanhol' ? 'Espanhol' : 'Inglês');
    setEditErrors({});
  };

  const handleToggleEditAccordion = (prof: UserAccount) => {
    if (editingProfileId === prof.id) {
      setEditingProfileId(null);
      setEditErrors({});
    } else {
      populateEditFields(prof);
      setEditingProfileId(prof.id);
    }
  };

  const handleDiscardEdit = (prof: UserAccount) => {
    populateEditFields(prof);
    setEditingProfileId(null);
  };

  const handleSaveEditedAccount = (prof: UserAccount) => {
    const newErrors: { name?: string; email?: string } = {};
    const trimmedName = editName.trim();
    const trimmedEmail = editEmail.trim();

    if (!trimmedName) {
      newErrors.name = 'Por favor, informe seu nome ou identificação.';
    }

    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      newErrors.email = 'Por favor, insira um endereço de e-mail válido (ex: seu.email@exemplo.com).';
    }

    if (Object.keys(newErrors).length > 0) {
      setEditErrors(newErrors);
      return;
    }

    setEditErrors({});

    const updatedProfile: UserAccount = {
      ...prof,
      name: trimmedName || 'Estudante',
      email: trimmedEmail,
      avatar: editAvatar,
      targetExam: editTargetExam.trim(),
      targetRole: editTargetRole.trim(),
      dailyGoalQuestions: editDailyGoalQuestions,
      experienceLevel: editExperienceLevel,
      foreign_language: editForeignLanguage,
    };

    const { savedAccount, profiles: updatedProfiles, isActiveProfile } =
      LocalStorageManager.updateUserProfile(updatedProfile);

    setProfiles(updatedProfiles);
    setEditingProfileId(null);

    if (isActiveProfile) {
      onUpdateAccount(savedAccount);

      // If cloud sync is active on this active account, update Firestore
      if (savedAccount.provider === 'google' && isGoogleFirebaseUser(auth.currentUser)) {
        syncUserDataToFirestore(auth.currentUser, savedAccount, {
          stats: LocalStorageManager.getStatistics(),
          srsItems: LocalStorageManager.getSRSItems(),
          answers: LocalStorageManager.getAnswers(),
          bookmarks: LocalStorageManager.getBookmarks(),
        }).catch((err) => {
          console.warn('Silent Firestore sync error on save profile:', err);
        });
      }
    }
  };

  const handleGoogleConnect = async () => {
    setIsGoogleLoading(true);
    setAuthError(null);
    setAuthErrorTitle('Falha na Autenticação');
    setHasPendingCloudSync(false);
    clearSyncNoticeTimeout();
    setSyncSuccessNotice(null);

    try {
      const previousAnonymousUid = auth.currentUser?.isAnonymous ? auth.currentUser.uid : undefined;
      const user = await signInWithGoogleReal();

      // Real identity returned by Google Authentication
      const googleName = user.displayName || account.name || 'Estudante';
      const googleEmail = user.email || '';
      const googleAvatar = user.photoURL || account.avatar || '🎯';

      // Verify if existing cloud data is stored in Firestore for this user
      let cloudData = null;
      try {
        cloudData = await loadUserDataFromFirestore(user.uid);
      } catch (loadErr) {
        console.warn('Could not read existing cloud data from Firestore:', loadErr);
      }

      // Merge and prepare real user account; cloud sync is only marked enabled once Firestore write succeeds
      const updated: UserAccount = {
        ...account,
        id: user.uid,
        name: cloudData?.account?.name || googleName,
        email: googleEmail,
        avatar: cloudData?.account?.avatar || googleAvatar,
        targetExam: cloudData?.account?.targetExam || account.targetExam,
        targetRole: cloudData?.account?.targetRole || account.targetRole,
        dailyGoalQuestions: cloudData?.account?.dailyGoalQuestions || account.dailyGoalQuestions,
        experienceLevel: (cloudData?.account?.experienceLevel as any) || account.experienceLevel,
        provider: 'google',
        isCloudSyncEnabled: false,
        lastLoginAt: new Date().toISOString(),
      };

      // Preserve local profile progress when upgrading a local profile to Google
      if (account.provider !== 'google' && account.id !== user.uid) {
        LocalStorageManager.copyProfileProgressIfEmpty(account.id, user.uid);
        if (isWelcomeOnboardingDone(account.id)) {
          markWelcomeOnboardingDone(user.uid);
        }
      }

      // Save active Google account first so subsequent writes target user.uid's scoped keys
      const saved = LocalStorageManager.saveUserAccount(updated);
      void registerTelemetryIdentityLink({
        googleUid: user.uid,
        email: user.email || '',
        previousAnonymousUid,
      });
      void trackTelemetryEvent('google_login', 'Login Google concluído', {
        uid: user.uid,
        email: user.email || '',
        displayName: saved.name,
        provider: 'google',
      });

      // If cloud progress exists (e.g. from previous device), deterministically merge with local progress
      if (cloudData) {
        LocalStorageManager.mergeProgress({
          stats: cloudData.stats as UserStatistics | undefined,
          srsItems: cloudData.srsItems as Record<number, SRSItem> | undefined,
          answers: cloudData.answers as Record<number, UserAnswerRecord[]> | undefined,
          bookmarks: cloudData.bookmarks as Record<number, UserBookmark> | undefined,
        });
      }

      onUpdateAccount(saved);
      if (isMountedRef.current) {
        setProfiles(LocalStorageManager.getUserProfiles());
      }
      onProfileChanged?.();

      // Perform immediate real synchronization of profile & progress to Firestore
      let syncResult: Awaited<ReturnType<typeof syncUserDataToFirestore>>;
      try {
        const accountToSync: UserAccount = { ...saved, isCloudSyncEnabled: true };
        syncResult = await syncUserDataToFirestore(user, accountToSync, {
          stats: LocalStorageManager.getStatistics(),
          srsItems: LocalStorageManager.getSRSItems(),
          answers: LocalStorageManager.getAnswers(),
          bookmarks: LocalStorageManager.getBookmarks(),
        });
        const syncedAccount = LocalStorageManager.saveUserAccount(accountToSync);
        onUpdateAccount(syncedAccount);
        if (isMountedRef.current) {
          setProfiles(LocalStorageManager.getUserProfiles());
          setHasPendingCloudSync(false);
        }
        if (syncResult.mergedProgress) {
          LocalStorageManager.mergeProgress(syncResult.mergedProgress);
          onProfileChanged?.();
        }
      } catch (syncErr: unknown) {
        console.warn('Initial Firestore sync failed after Google sign-in:', syncErr);
        if (isMountedRef.current) {
          setHasPendingCloudSync(true);
          setAuthErrorTitle('Sincronização Pendente');
          setAuthError(
            'Conta Google conectada neste dispositivo, mas a sincronização inicial com a nuvem falhou. Clique em "Sincronizar" para tentar novamente.'
          );
        }
        return;
      }

      // Load, merge, and sync Question Databases with Firestore (preserving deletion tombstones & local enrichments)
      try {
        const cloudSnapshot = await loadDatabasesSnapshotFromFirestore(user.uid);
        const localDeletedIds = LocalStorageManager.getDeletedDatabaseIds();
        const mergedDeletedIds = Array.from(
          new Set([...localDeletedIds, ...cloudSnapshot.deletedDatabaseIds])
        );
        LocalStorageManager.saveDeletedDatabaseIds(mergedDeletedIds);

        const localDbs = LocalStorageManager.getDatabases();
        const mergedDbs = mergeCloudDatabasesWithLocal(
          localDbs,
          cloudSnapshot.databases,
          mergedDeletedIds
        );
        LocalStorageManager.saveDatabases(mergedDbs);
        if (onDatabasesUpdated) {
          onDatabasesUpdated(mergedDbs);
        }
        await syncDatabasesToFirestore(user.uid, mergedDbs, mergedDeletedIds);
      } catch (dbSyncErr) {
        console.warn('Could not sync question databases on Google connect:', dbSyncErr);
      }

      // If no local AI keys exist, check if user has an encrypted vault in Firestore
      if (!hasAnyAIKey() && onOpenBYOKModal) {
        try {
          const vault = await loadEncryptedKeysFromFirestore(user.uid);
          if (vault) {
            onClose();
            onOpenBYOKModal();
            return;
          }
        } catch {
          // Ignore vault check error
        }
      }

      if (isMountedRef.current) {
        const syncTime = new Date(syncResult.lastSyncedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        scheduleSyncNotice(`Conta Google conectada com sucesso! Bancos e progresso sincronizados às ${syncTime}.`);
      }
    } catch (err: unknown) {
      console.error('Google Sign-In Error:', err);
      const friendlyMsg = getFriendlyAuthErrorMessage(err);
      if (isMountedRef.current) {
        setAuthErrorTitle('Falha na Autenticação');
        setAuthError(friendlyMsg);
      }
    } finally {
      if (isMountedRef.current) {
        setIsGoogleLoading(false);
      }
    }
  };

  const handleGoogleDisconnect = async () => {
    setIsGoogleLoading(true);
    setAuthError(null);
    setAuthErrorTitle('Falha na Autenticação');
    clearSyncNoticeTimeout();
    setSyncSuccessNotice(null);

    try {
      // Real signOut from Firebase Auth
      await signOutReal();

      const updated: UserAccount = {
        ...account,
        provider: 'local',
        isCloudSyncEnabled: false,
      };
      const saved = LocalStorageManager.saveUserAccount(updated);
      onUpdateAccount(saved);
      if (isMountedRef.current) {
        setHasPendingCloudSync(false);
        setProfiles(LocalStorageManager.getUserProfiles());
        scheduleSyncNotice('Sessão do Google encerrada com sucesso. Seus dados continuam salvos localmente neste dispositivo.');
      }
    } catch (err: unknown) {
      console.error('Sign-Out Error:', err);
      if (isMountedRef.current) {
        setAuthErrorTitle('Falha na Autenticação');
        setAuthError('Falha ao desconectar da Conta Google. Tente novamente.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsGoogleLoading(false);
      }
    }
  };

  const handleManualSync = async () => {
    if (!isGoogleFirebaseUser(auth.currentUser) || account.provider !== 'google') return;
    setIsSyncingCloud(true);
    setAuthError(null);
    setAuthErrorTitle('Sincronização Pendente');

    try {
      const accountToSync: UserAccount = account.isCloudSyncEnabled
        ? account
        : { ...account, isCloudSyncEnabled: true };

      const syncResult = await syncUserDataToFirestore(auth.currentUser, accountToSync, {
        stats: LocalStorageManager.getStatistics(),
        srsItems: LocalStorageManager.getSRSItems(),
        answers: LocalStorageManager.getAnswers(),
        bookmarks: LocalStorageManager.getBookmarks(),
      });

      if (!account.isCloudSyncEnabled) {
        const syncedAccount = LocalStorageManager.saveUserAccount(accountToSync);
        onUpdateAccount(syncedAccount);
        if (isMountedRef.current) {
          setProfiles(LocalStorageManager.getUserProfiles());
        }
      }

      if (syncResult.mergedProgress) {
        LocalStorageManager.mergeProgress(syncResult.mergedProgress);
        onProfileChanged?.();
      }

      const cloudSnapshot = await loadDatabasesSnapshotFromFirestore(auth.currentUser.uid);
      const localDeletedIds = LocalStorageManager.getDeletedDatabaseIds();
      const mergedDeletedIds = Array.from(
        new Set([...localDeletedIds, ...cloudSnapshot.deletedDatabaseIds])
      );
      LocalStorageManager.saveDeletedDatabaseIds(mergedDeletedIds);

      const localDbs = LocalStorageManager.getDatabases();
      const mergedDbs = mergeCloudDatabasesWithLocal(
        localDbs,
        cloudSnapshot.databases,
        mergedDeletedIds
      );
      LocalStorageManager.saveDatabases(mergedDbs);
      if (onDatabasesUpdated) {
        onDatabasesUpdated(mergedDbs);
      }
      await syncDatabasesToFirestore(auth.currentUser.uid, mergedDbs, mergedDeletedIds);

      if (isMountedRef.current) {
        setHasPendingCloudSync(false);
        const syncTime = new Date(syncResult.lastSyncedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        scheduleSyncNotice(`Sincronização de progresso e bancos (${mergedDbs.length}) concluída às ${syncTime}!`);
      }
    } catch (err: unknown) {
      console.error('Manual Cloud Sync Error:', err);
      if (isMountedRef.current) {
        setHasPendingCloudSync(true);
        setAuthErrorTitle('Sincronização Pendente');
        setAuthError('Falha na sincronização com a nuvem. Verifique sua conexão com a internet.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsSyncingCloud(false);
      }
    }
  };

  const handleRequestPersistence = async () => {
    setIsPersisting(true);
    const granted = await requestPersistentStorage();
    if (!isMountedRef.current) return;
    setIsPersisting(false);
    if (granted) {
      schedulePersistNotice('Armazenamento blindado com sucesso! Seus dados não serão removidos pelo navegador.');
      const info = await checkStorageMetrics();
      if (isMountedRef.current) {
        setStorageInfo(info);
      }
    } else {
      schedulePersistNotice('O navegador manteve o modo padrão de armazenamento sob demanda.');
    }
  };

  const handleCreateNewProfile = () => {
    if (!newProfileName.trim()) return;
    const newAccount: UserAccount = {
      id: `profile_${Date.now()}`,
      name: newProfileName.trim(),
      email: '',
      avatar: '🎯',
      targetExam: '',
      targetRole: '',
      dailyGoalQuestions: 30,
      experienceLevel: 'intermediario',
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
      isCloudSyncEnabled: false,
      provider: 'local',
    };
    const saved = LocalStorageManager.saveUserAccount(newAccount);
    onUpdateAccount(saved);
    setProfiles(LocalStorageManager.getUserProfiles());
    setNewProfileName('');
    setIsCreatingProfile(false);
    setEditingProfileId(null);
    setEditErrors({});
    onProfileChanged?.();
  };

  const handleSwitchProfile = (profileId: string) => {
    const switched = LocalStorageManager.switchUserProfile(profileId);
    onUpdateAccount(switched);
    setEditingProfileId(null);
    setEditErrors({});
    onProfileChanged?.();
  };

  const handleDeleteProfile = (profileId: string) => {
    if (profiles.length <= 1) return;
    setProfileToDelete(profileId);
  };

  const confirmDeleteProfile = () => {
    if (!profileToDelete) return;
    const remaining = LocalStorageManager.deleteUserProfile(profileToDelete);
    setProfiles(remaining);
    if (editingProfileId === profileToDelete) {
      setEditingProfileId(null);
      setEditErrors({});
    }
    const current = LocalStorageManager.getUserAccount();
    onUpdateAccount(current);
    if (current.id !== account.id) {
      onProfileChanged?.();
    }
    setProfileToDelete(null);
  };

  const handleExportAccountData = (targetAccount: UserAccount) => {
    const profileStats = LocalStorageManager.getStatistics(targetAccount.id);
    const backupObj = {
      version: '2.0',
      account: targetAccount,
      statistics: profileStats,
      exportedAt: new Date().toISOString(),
      platform: 'Silenon',
    };
    const blob = new Blob([JSON.stringify(backupObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateStr = new Date().toISOString().split('T')[0];
    const safeName =
      targetAccount.name
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'estudante';
    a.download = `silenon-perfil-${safeName}-${dateStr}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      onClick={() => {
        if (!isGoogleLoading && !isSyncingCloud && !isPersisting) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 theme-backdrop-vignette"
    >
      <div 
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-account-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="theme-modal theme-modal-enter w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-modal shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="relative z-10 flex items-center justify-between px-5 py-4 bg-surface shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-pill flex items-center justify-center text-xl bg-accent-subtle border border-accent/30 shrink-0 overflow-hidden">
              {account.avatar?.startsWith('http') ? (
                <img 
                  src={account.avatar} 
                  alt={account.name} 
                  className="w-full h-full object-cover rounded-pill avatar-icon" 
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="avatar-icon emoji-filter" data-emoji="true" aria-hidden="true">{account.avatar}</span>
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2
                  id="user-account-modal-title"
                  className="text-base font-bold text-primary theme-text-primary"
                >
                  {account.name}
                </h2>
                {account.provider === 'google' ? (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-pill bg-success-bg text-success border border-success-border flex items-center gap-1">
                    <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                    <span>Conta Google</span>
                  </span>
                ) : (
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-pill bg-surface-subtle text-muted border border-border">
                    Perfil Local
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-control text-muted hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
            title="Fechar (Esc)"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
          <div
            aria-hidden="true"
            className="absolute top-full inset-x-0 h-6 pointer-events-none"
            style={{
              background:
                'linear-gradient(to bottom, var(--theme-surface) 0%, transparent 100%)',
            }}
          />
        </div>

        {/* Tab Navigation & Horizontal Swipe Carousel */}
        <HorizontalTabCarousel<UserAccountTabId>
          activeIndex={Math.max(0, ACCOUNT_TAB_IDS.indexOf(activeTab))}
          onChange={(idx) => setActiveTab(ACCOUNT_TAB_IDS[idx] ?? 'profile')}
          indicatorVariant="underline"
          enableContentSwipe={true}
          autoHeight={true}
          measureDeps={[
            isOpen,
            profiles.length,
            editingProfileId,
            isCreatingProfile,
            storageInfo,
            authError,
            syncSuccessNotice,
            persistSuccessMsg,
          ]}
          className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden"
          tabBarClassName="px-3 sm:px-5 gap-3 sm:gap-6"
          tabButtonClassName="text-[11px] sm:text-xs"
          slideClassName="p-4 sm:p-5 overflow-x-hidden"
          ariaLabel="Seções da conta"
          tabs={[
            {
              id: 'profile',
              label: 'Perfil e Metas',
              icon: <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
              content: (
            <div className="space-y-4">
              {/* Account Quick Stats Bar (Clickable navigation to Metrics) */}
              <button
                type="button"
                id="btn-account-stats-to-metrics"
                onClick={() => {
                  if (onNavigateToMetrics) {
                    onClose();
                    onNavigateToMetrics();
                  }
                }}
                className="w-full grid grid-cols-2 sm:grid-cols-4 gap-2 p-3 rounded-card border border-border theme-card-subtle text-center hover:border-accent transition-all cursor-pointer group"
                title="Clique para abrir o painel de Evolução"
              >
                <div>
                  <div className="text-[10px] text-muted uppercase font-semibold group-hover:text-primary transition-colors">Resolvidas</div>
                  <div className="text-base font-bold text-primary theme-text-primary">
                    {stats.total_answered}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-muted uppercase font-semibold group-hover:text-success transition-colors">Acertos</div>
                  <div className="text-base font-bold text-success">
                    {stats.total_correct}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-muted uppercase font-semibold group-hover:text-warning transition-colors">Ofensiva</div>
                  <div className="text-base font-bold text-warning flex items-center justify-center gap-0.5">
                    <Flame className="w-3.5 h-3.5 fill-warning text-warning" aria-hidden="true" />
                    <span>{stats.streak_days}d</span>
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-muted uppercase font-semibold group-hover:text-accent transition-colors">XP Total</div>
                  <div className="text-base font-bold text-accent">
                    {stats.xp_points}
                  </div>
                </div>
              </button>

              {/* Google Account Connection Banner */}
              <div className="space-y-2.5">
                {account.provider === 'google' ? (
                  <div className="p-4 rounded-card border border-border theme-card">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-control bg-surface-subtle border border-border flex items-center justify-center text-sm font-bold text-secondary shrink-0" aria-hidden="true">
                          {isGoogleLoading ? (
                            <Loader2 className="w-4 h-4 motion-safe:animate-spin text-accent" aria-hidden="true" />
                          ) : (
                            <span>G</span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-bold text-primary theme-text-primary">
                              Conta Google Conectada
                            </span>
                            {account.isCloudSyncEnabled && !hasPendingCloudSync ? (
                              <span className="text-[10px] font-medium px-2 py-0.5 rounded-pill bg-success-bg text-success border border-success-border flex items-center gap-1">
                                <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                                <span>Sincronia Ativa</span>
                              </span>
                            ) : (
                              <span className="text-[10px] font-medium px-2 py-0.5 rounded-pill bg-warning-bg text-warning border border-warning-border flex items-center gap-1">
                                <AlertCircle className="w-3 h-3" aria-hidden="true" />
                                <span>Sincronização Pendente</span>
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted theme-text-muted truncate">
                            {account.isCloudSyncEnabled && !hasPendingCloudSync
                              ? `${account.email || 'Autenticado'} • Progresso e provas salvos na nuvem`
                              : `${account.email || 'Autenticado'} • Salvo localmente, clique em Sincronizar`}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={handleManualSync}
                          disabled={isSyncingCloud || isGoogleLoading}
                          className="min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-control border border-border bg-surface-subtle hover:bg-surface-hover text-secondary transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                          title="Sincronizar progresso com a nuvem agora"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCloud ? 'motion-safe:animate-spin text-accent' : ''}`} aria-hidden="true" />
                          <span>{isSyncingCloud ? 'Sincronizando...' : 'Sincronizar'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleGoogleDisconnect}
                          disabled={isGoogleLoading}
                          className="min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-control border border-border text-secondary hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isGoogleLoading ? 'Aguarde...' : 'Desconectar'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleGoogleConnect}
                    disabled={isGoogleLoading}
                    className="w-full p-4 rounded-card border border-border theme-card hover:bg-surface-hover transition-colors cursor-pointer flex flex-wrap items-center justify-between gap-3 text-left disabled:opacity-50"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-control bg-surface-subtle border border-border flex items-center justify-center text-sm font-bold text-accent shrink-0" aria-hidden="true">
                        {isGoogleLoading ? (
                          <Loader2 className="w-4 h-4 motion-safe:animate-spin text-accent" aria-hidden="true" />
                        ) : (
                          <span>G</span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-primary theme-text-primary">
                          {isGoogleLoading ? 'Conectando...' : 'Entrar com Google'}
                        </div>
                        <div className="text-[11px] text-muted theme-text-muted truncate">
                          Entre para sincronizar entre dispositivos
                        </div>
                      </div>
                    </div>

                    <span className="text-[10px] font-medium px-2.5 py-0.5 rounded-pill bg-surface-subtle text-muted border border-border shrink-0">
                      Backup na Nuvem
                    </span>
                  </button>
                )}

                {/* Error Banner */}
                {authError && (
                  <div className="p-3 rounded-control border border-danger/40 bg-danger/10 text-xs text-danger flex items-start gap-2 animate-in fade-in">
                    <AlertCircle className="w-4 h-4 shrink-0 text-danger mt-0.5" aria-hidden="true" />
                    <div className="space-y-0.5">
                      <span className="font-semibold block">{authErrorTitle}</span>
                      <span>{authError}</span>
                    </div>
                  </div>
                )}

                {/* Success Banner */}
                {syncSuccessNotice && (
                  <div className="p-3 rounded-control border border-accent/40 bg-accent-subtle text-xs text-accent flex items-start gap-2 animate-in fade-in">
                    <Check className="w-4 h-4 shrink-0 text-accent mt-0.5" aria-hidden="true" />
                    <span>{syncSuccessNotice}</span>
                  </div>
                )}
              </div>
            </div>
              ),
            },
            {
              id: 'storage',
              label: (
                <>
                  Armazenamento<span className="hidden sm:inline"> e Limites</span>
                </>
              ),
              icon: <HardDrive className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
              content: (
            <div className="space-y-4">
              {/* Storage Telemetry Meter */}
              <div className="p-4 rounded-card border border-border theme-card space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-accent" aria-hidden="true" />
                    <span className="text-xs font-bold text-primary theme-text-primary">
                      Uso de Armazenamento
                    </span>
                  </div>
                  <span className="text-xs font-mono font-semibold text-secondary theme-text-secondary">
                    {storageInfo ? `${storageInfo.usageFormatted} / ${storageInfo.quotaFormatted}` : 'Calculando...'}
                  </span>
                </div>

                {/* Progress bar */}
                <div
                  role="progressbar"
                  aria-valuenow={storageInfo?.percentUsed ?? 0}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Uso de armazenamento local"
                  className="w-full h-2 rounded-pill bg-surface-subtle border border-border overflow-hidden"
                >
                  <div 
                    className="h-full bg-accent rounded-pill transition-all duration-500"
                    style={{ width: `${Math.max(1, storageInfo?.percentUsed || 0)}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted theme-text-muted">
                  <span>Provas, respostas e revisões salvas no aparelho</span>
                  <span>{storageInfo?.percentUsed ?? 0}% utilizado</span>
                </div>
              </div>

              {/* Persistence Lock Status */}
              <div className="p-4 rounded-card border border-border theme-card space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-primary theme-text-primary">
                      <Lock
                        className={`w-3.5 h-3.5 ${
                          storageInfo?.isPersisted ? 'text-success' : 'text-warning'
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        {storageInfo?.isPersisted
                          ? 'Progresso protegido'
                          : 'Proteção ainda não ativada'}
                      </span>
                    </div>
                    <p className="text-xs text-muted theme-text-muted mt-0.5 leading-relaxed">
                      {storageInfo?.isPersisted
                        ? 'O navegador não apagará seus dados automaticamente.'
                        : 'Ative para evitar que o navegador apague seu histórico se faltar espaço.'}
                    </p>
                  </div>
                  {!storageInfo?.isPersisted && (
                    <button
                      type="button"
                      onClick={handleRequestPersistence}
                      disabled={isPersisting}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-control bg-warning hover:opacity-90 text-warning-contrast shrink-0 transition-colors cursor-pointer shadow-xs"
                    >
                      {isPersisting ? 'Protegendo...' : 'Proteger Dados'}
                    </button>
                  )}
                </div>
                {persistSuccessMsg && (
                  <div className="text-xs font-semibold text-success flex items-center gap-1 pt-1">
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{persistSuccessMsg}</span>
                  </div>
                )}
              </div>

              {/* Zona de Perigo / Dados Locais dentro da aba Armazenamento */}
              {onResetProgress && (
                <div className="pt-4 border-t border-border">
                  <div className="p-4 rounded-card border border-danger-border/70 bg-danger-bg/30 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-danger">
                        Zona de Perigo / Dados Locais
                      </div>
                      <p className="text-[11px] text-muted mt-0.5 leading-relaxed">
                        Limpa estatísticas, histórico e caderno de erros mantendo seus bancos.
                      </p>
                    </div>
                    <button
                      type="button"
                      id="zerar-progresso-btn"
                      onClick={() => setShowResetProgressConfirm(true)}
                      className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs text-danger hover:bg-danger-bg rounded-control border border-danger-border transition-colors font-medium cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Zerar Progresso</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
              ),
            },
            {
              id: 'profiles',
              label: `Contas (${profiles.length})`,
              icon: <Target className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
              content: (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <h3 className="text-xs font-bold text-primary theme-text-primary">
                    Gerenciar Contas
                  </h3>
                  <p className="text-xs text-muted theme-text-muted">
                    Crie múltiplas contas para organizar seus estudos por matérias, simulados ou metas.
                  </p>
                </div>
                {!isCreatingProfile && (
                  <button
                    type="button"
                    onClick={() => setIsCreatingProfile(true)}
                    className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-control theme-btn-accent transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Novo Perfil</span>
                  </button>
                )}
              </div>

              {isCreatingProfile && (
                <div className="p-3 rounded-card border border-accent/30 bg-accent-subtle space-y-2">
                  <label htmlFor="new-profile-name-input" className="block text-xs font-semibold text-accent">
                    Nome do Novo Perfil
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="new-profile-name-input"
                      type="text"
                      value={newProfileName}
                      onChange={(e) => setNewProfileName(e.target.value)}
                      placeholder="Ex: Foco ENEM, Matemática, Revisão Final"
                      className="flex-1 min-w-[160px] min-h-[36px] px-3 py-1.5 text-xs rounded-control theme-input placeholder:text-secondary/60 focus:outline-hidden focus:border-accent"
                    />
                    <button
                      type="button"
                      onClick={handleCreateNewProfile}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-control theme-btn-accent transition-colors cursor-pointer"
                    >
                      Criar
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsCreatingProfile(false)}
                      className="min-h-[36px] px-3 py-1.5 text-xs rounded-control border border-border bg-surface hover:bg-surface-hover text-secondary transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </div>
              )}

              {/* Profiles List */}
              <div className="space-y-2">
                {profiles.map((prof) => {
                  const isActive = prof.id === account.id;
                  const isEditing = editingProfileId === prof.id;
                  return (
                    <div
                      key={prof.id}
                      className={`p-3 rounded-card border transition-all ${
                        isActive
                          ? 'border-accent bg-accent-subtle shadow-xs'
                          : 'theme-card hover:border-accent'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-pill flex items-center justify-center text-lg bg-surface-subtle border border-border shrink-0 overflow-hidden">
                            {prof.avatar?.startsWith('http') ? (
                              <img 
                                src={prof.avatar} 
                                alt={prof.name} 
                                className="w-full h-full object-cover rounded-pill avatar-icon" 
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <span className="avatar-icon emoji-filter" data-emoji="true" aria-hidden="true">{prof.avatar}</span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-primary theme-text-primary truncate">
                                {prof.name}
                              </span>
                              {isActive && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-pill bg-accent text-accent-contrast shrink-0">
                                  Ativo
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-muted theme-text-muted block truncate">
                              {prof.targetExam ? `${prof.targetExam} • ` : ''}Meta: {prof.dailyGoalQuestions}q/dia
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 ml-auto">
                          {!isActive && (
                            <button
                              type="button"
                              onClick={() => handleSwitchProfile(prof.id)}
                              className="w-9 h-9 inline-flex items-center justify-center rounded-control theme-text-muted text-secondary hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
                              title="Alternar conta"
                              aria-label="Alternar conta"
                            >
                              <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleExportAccountData(prof)}
                            className="w-9 h-9 inline-flex items-center justify-center rounded-control theme-text-muted text-secondary hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer"
                            title="Baixar backup do perfil (progresso e estatísticas, sem incluir os arquivos de provas/cadernos)"
                            aria-label="Baixar backup do perfil (somente progresso do perfil, sem incluir os arquivos de provas/cadernos)"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleEditAccordion(prof)}
                            className={`w-9 h-9 inline-flex items-center justify-center rounded-control theme-text-muted text-secondary hover:text-primary hover:bg-surface-hover transition-colors cursor-pointer ${
                              isEditing ? 'bg-surface-hover text-primary' : ''
                            }`}
                            title={isEditing ? 'Fechar edição' : 'Editar conta'}
                            aria-label={isEditing ? 'Fechar edição' : 'Editar conta'}
                            aria-expanded={isEditing}
                          >
                            <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                          {profiles.length > 1 && !isActive && (
                            <button
                              type="button"
                              onClick={() => handleDeleteProfile(prof.id)}
                              className="w-9 h-9 inline-flex items-center justify-center rounded-control theme-text-muted text-secondary hover:text-danger hover:bg-danger-bg transition-colors cursor-pointer"
                              title="Excluir conta"
                              aria-label="Excluir conta"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isEditing && (
                        <div className="mt-3 pt-3 border-t border-border space-y-4 animate-in fade-in duration-150">
                          {/* Avatar Selector */}
                          <div>
                            <label className="block text-xs font-semibold text-secondary theme-text-secondary mb-1.5">
                              Avatar da conta
                            </label>
                            <div className="flex flex-wrap gap-2">
                              {AVATAR_OPTIONS.map((icon) => (
                                <button
                                  key={icon}
                                  type="button"
                                  onClick={() => setEditAvatar(icon)}
                                  aria-label={`Selecionar avatar ${icon}`}
                                  aria-pressed={editAvatar === icon}
                                  className={`w-9 h-9 rounded-control text-lg flex items-center justify-center border transition-all cursor-pointer ${
                                    editAvatar === icon
                                      ? 'border-accent bg-accent-subtle scale-110 shadow-xs'
                                      : 'border-border hover:border-accent theme-card'
                                  }`}
                                >
                                  <span className="avatar-icon emoji-filter" data-emoji="true" aria-hidden="true">{icon}</span>
                                </button>
                              ))}
                            </div>
                          </div>

                          {/* Profile Inputs */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label htmlFor={`edit-profile-name-${prof.id}`} className="block text-xs font-medium text-secondary theme-text-secondary mb-1">
                                Nome / Apelido *
                              </label>
                              <input
                                id={`edit-profile-name-${prof.id}`}
                                type="text"
                                value={editName}
                                onChange={(e) => {
                                  setEditName(e.target.value);
                                  if (editErrors.name) {
                                    setEditErrors(prev => ({ ...prev, name: undefined }));
                                  }
                                }}
                                placeholder="Seu nome ou identificação"
                                className={`w-full px-3 py-2 text-sm rounded-control theme-input placeholder:text-secondary/60 focus:outline-hidden ${
                                  editErrors.name ? 'border-danger focus:border-danger' : 'focus:border-accent'
                                }`}
                              />
                              {editErrors.name && (
                                <div className="mt-1.5 text-xs text-danger flex items-center gap-1.5" role="alert">
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-danger" aria-hidden="true" />
                                  <span>{editErrors.name}</span>
                                </div>
                              )}
                            </div>
                            <div>
                              <label htmlFor={`edit-profile-email-${prof.id}`} className="block text-xs font-medium text-secondary theme-text-secondary mb-1">
                                E-mail
                              </label>
                              <input
                                id={`edit-profile-email-${prof.id}`}
                                type="text"
                                value={editEmail}
                                onChange={(e) => {
                                  setEditEmail(e.target.value);
                                  if (editErrors.email) {
                                    setEditErrors(prev => ({ ...prev, email: undefined }));
                                  }
                                }}
                                placeholder="seu.email@exemplo.com"
                                className={`w-full px-3 py-2 text-sm rounded-control theme-input placeholder:text-secondary/60 focus:outline-hidden ${
                                  editErrors.email ? 'border-danger focus:border-danger' : 'focus:border-accent'
                                }`}
                              />
                              {editErrors.email && (
                                <div className="mt-1.5 text-xs text-danger flex items-center gap-1.5" role="alert">
                                  <AlertCircle className="w-3.5 h-3.5 shrink-0 text-danger" aria-hidden="true" />
                                  <span>{editErrors.email}</span>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Target Exam & Role */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label htmlFor={`edit-profile-exam-${prof.id}`} className="block text-xs font-medium text-secondary theme-text-secondary mb-1">
                                Área / Foco de Estudo
                              </label>
                              <input
                                id={`edit-profile-exam-${prof.id}`}
                                type="text"
                                value={editTargetExam}
                                onChange={(e) => setEditTargetExam(e.target.value)}
                                placeholder="Ex: ENEM / Medicina"
                                className="w-full px-3 py-2 text-sm rounded-control theme-input placeholder:text-secondary/60 focus:outline-hidden focus:border-accent"
                              />
                            </div>
                            <div>
                              <label htmlFor={`edit-profile-role-${prof.id}`} className="block text-xs font-medium text-secondary theme-text-secondary mb-1">
                                Meta de Conhecimento / Módulo
                              </label>
                              <input
                                id={`edit-profile-role-${prof.id}`}
                                type="text"
                                value={editTargetRole}
                                onChange={(e) => setEditTargetRole(e.target.value)}
                                placeholder="Ex: Ciências da Natureza e Matemática"
                                className="w-full px-3 py-2 text-sm rounded-control theme-input placeholder:text-secondary/60 focus:outline-hidden focus:border-accent"
                              />
                            </div>
                          </div>

                          {/* Daily Goal & Level */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label htmlFor={`edit-profile-goal-${prof.id}`} className="block text-xs font-medium text-secondary theme-text-secondary mb-1">
                                Meta Diária de Questões
                              </label>
                              <select
                                id={`edit-profile-goal-${prof.id}`}
                                value={editDailyGoalQuestions}
                                onChange={(e) => setEditDailyGoalQuestions(Number(e.target.value))}
                                className="w-full px-3 py-2 text-sm rounded-control border border-border bg-surface text-primary focus:outline-hidden focus:border-accent cursor-pointer"
                              >
                                <option value={15}>15 questões / dia (Ritmo Leve)</option>
                                <option value={30}>30 questões / dia (Ritmo Constante)</option>
                                <option value={50}>50 questões / dia (Foco Intenso)</option>
                                <option value={80}>80 questões / dia (Aprofundamento)</option>
                                <option value={100}>100+ questões / dia (Modo Imersivo)</option>
                              </select>
                            </div>
                            <div>
                              <label htmlFor={`edit-profile-level-${prof.id}`} className="block text-xs font-medium text-secondary theme-text-secondary mb-1">
                                Nível de Experiência
                              </label>
                              <select
                                id={`edit-profile-level-${prof.id}`}
                                value={editExperienceLevel}
                                onChange={(e) => setEditExperienceLevel(e.target.value as UserAccount['experienceLevel'])}
                                className="w-full px-3 py-2 text-sm rounded-control border border-border bg-surface text-primary focus:outline-hidden focus:border-accent cursor-pointer"
                              >
                                <option value="iniciante">Iniciante (Primeiros passos)</option>
                                <option value="intermediario">Intermediário (Base consolidada)</option>
                                <option value="avancado">Avançado (Alto índice de acertos)</option>
                                <option value="faixa_preta">Domínio Pleno / Especialista</option>
                              </select>
                            </div>
                          </div>

                          {/* Foreign Language Option (ENEM Day 1) */}
                          <div>
                            <span className="block text-xs font-medium text-secondary theme-text-secondary mb-1">
                              Língua estrangeira (ENEM 1º Dia)
                            </span>
                            <DraggablePillSwitcher<ForeignLanguageOption>
                              items={FOREIGN_LANGUAGE_PILL_ITEMS}
                              activeId={editForeignLanguage}
                              dragThreshold={5}
                              stopPointerDownPropagation={true}
                              useFadeOpacity={true}
                              title="Clique diretamente ou arraste para alternar a língua estrangeira"
                              containerClassName="relative flex items-center w-full p-1 rounded-card theme-card-subtle shadow-inner select-none touch-none"
                              indicatorClassName="absolute rounded-control bg-surface text-primary theme-text-primary shadow-xs border border-border/70 pointer-events-none"
                              buttonClassName={(isActiveOption) =>
                                `relative z-10 flex-1 w-0 basis-0 min-w-0 min-h-[36px] flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-semibold rounded-control transition-colors whitespace-nowrap cursor-pointer select-none ${
                                  isActiveOption
                                    ? 'text-primary theme-text-primary font-bold'
                                    : 'text-secondary theme-text-secondary hover:text-primary'
                                }`
                              }
                              onSelect={(nextLang) => {
                                setEditForeignLanguage(nextLang);
                                if (isActive) {
                                  const updatedActive: UserAccount = {
                                    ...prof,
                                    foreign_language: nextLang,
                                  };
                                  LocalStorageManager.saveUserAccount(updatedActive);
                                  setProfiles(LocalStorageManager.getUserProfiles());
                                  onUpdateAccount(updatedActive);
                                }
                              }}
                            />
                          </div>

                          {/* Accordion Footer */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => handleDiscardEdit(prof)}
                              className="min-h-[36px] px-3 py-2 text-xs font-medium rounded-control theme-btn-secondary transition-colors cursor-pointer"
                            >
                              Descartar alterações
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditedAccount(prof)}
                              className="min-h-[36px] px-4 py-2 text-xs font-semibold rounded-control theme-btn-accent transition-colors cursor-pointer shadow-xs"
                            >
                              Salvar Alterações
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
              ),
            },
          ] satisfies HorizontalTabItem<UserAccountTabId>[]}
        />
      </div>

      <ConfirmModal
        isOpen={!!profileToDelete}
        title="Excluir Perfil de Estudos"
        message="Tem certeza que deseja excluir este perfil de estudos? Os dados locais deste perfil serão removidos permanentemente."
        confirmLabel="Excluir Perfil"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={confirmDeleteProfile}
        onCancel={() => setProfileToDelete(null)}
      />

      <ConfirmModal
        isOpen={showResetProgressConfirm}
        title="Zerar todo o progresso e histórico?"
        message="Esta ação apagará todas as suas estatísticas, histórico de respostas e anotações do caderno de erros. Seus bancos de questões instalados continuarão intactos."
        confirmLabel="Sim, Zerar Tudo"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={() => {
          onResetProgress?.();
          setShowResetProgressConfirm(false);
        }}
        onCancel={() => setShowResetProgressConfirm(false)}
      />
    </div>,
    document.body
  );
};
