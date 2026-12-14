import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { 
  X, 
  Database, 
  Upload, 
  RefreshCw, 
  CheckCircle2, 
  AlertCircle, 
  Trash2,
  Check,
  Tag,
  PenLine,
  FolderOpen,
  Compass,
  Library,
  Search,
  Download,
  ExternalLink,
  Loader2,
  BookOpen,
  Info,
} from 'lucide-react';
import { Question, QuestionDatabase } from '../types/question';
import { LiveSwitch } from './ui/LiveSwitch';
import { DatabaseRow } from './DatabaseRow';
import { LocalStorageManager } from '../lib/storage';
import { analyzeQuestionBankForNaming, BankAnalysisResult } from '../lib/databaseAnalyzer';
import { countUniqueQuestions } from '../lib/duplicateEngine';
import { normalizeQuestionToSchemaV2, SCHEMA_V2_VERSION } from '../lib/schemaV2Migrator';
import { importQuestionBankFromZip } from '../lib/zipBankImporter';
import { DisableTipsModal, useTipsPreference } from './DisableTipsModal';
import {
  HubCatalogItem,
  fetchHubCatalog,
  extractFilenameFromUrl,
  findInstalledDatabaseForCatalogItem,
} from '../lib/hubCatalog';
import { trackTelemetryEvent } from '../lib/telemetry';

interface DatabaseManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  databases: QuestionDatabase[];
  activeDatabaseId: string | 'all';
  onSelectDatabase: (dbId: string | 'all') => void;
  onAddDatabase: (
    newDb: {
      name: string;
      filename?: string;
      databaseId?: string;
      catalog_version?: string;
      questions: Question[];
    },
    activateImmediately: boolean
  ) => void;
  onRenameDatabase: (id: string, newName: string) => void;
  onDeleteDatabase: (id: string) => void;
  onRestoreDefault: () => void | Promise<void>;
  onRestoreBackupSuccess: () => void;
}

export const DatabaseManagerModal: React.FC<DatabaseManagerModalProps> = ({
  isOpen,
  onClose,
  databases,
  activeDatabaseId,
  onSelectDatabase,
  onAddDatabase,
  onRenameDatabase,
  onDeleteDatabase,
  onRestoreDefault,
  onRestoreBackupSuccess,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Drag and Drop State
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [isProcessingFile, setIsProcessingFile] = useState<boolean>(false);
  const dragCounterRef = useRef<number>(0);

  // Staged Upload State
  const [stagedUpload, setStagedUpload] = useState<{
    file: File;
    databaseId?: string;
    rawQuestions: Question[];
    analysis: BankAnalysisResult;
    chosenName: string;
    activateNow: boolean;
  } | null>(null);

  // Inline rename state
  const [editingDbId, setEditingDbId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string>('');

  // In-app Confirmation States (Bypasses iframe window.confirm restrictions)
  const [confirmDeleteDb, setConfirmDeleteDb] = useState<QuestionDatabase | null>(null);
  const [showConfirmRestore, setShowConfirmRestore] = useState<boolean>(false);
  const [isDisableTipsModalOpen, setIsDisableTipsModalOpen] = useState<boolean>(false);
  const { showTips } = useTipsPreference();

  // Top Tabs: Biblioteca (installed) vs Explorar (hub catalog)
  const [activeTab, setActiveTab] = useState<'library' | 'explore'>('library');
  const [catalogItems, setCatalogItems] = useState<HubCatalogItem[]>([]);
  const [isLoadingCatalog, setIsLoadingCatalog] = useState<boolean>(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogSearch, setCatalogSearch] = useState<string>('');
  const [selectedCatalogTag, setSelectedCatalogTag] = useState<string>('Todos');
  const [selectedCatalogId, setSelectedCatalogId] = useState<string | null>(null);
  const [installingCatalogId, setInstallingCatalogId] = useState<string | null>(null);
  const [isOfflineTipOpen, setIsOfflineTipOpen] = useState<boolean>(false);
  const offlineTipRef = useRef<HTMLDivElement>(null);
  const catalogAbortControllerRef = useRef<AbortController | null>(null);
  const installAbortControllerRef = useRef<AbortController | null>(null);
  const reloadTimeoutRef = useRef<number | null>(null);

  const abortPendingRequests = () => {
    if (catalogAbortControllerRef.current) {
      catalogAbortControllerRef.current.abort();
      catalogAbortControllerRef.current = null;
    }
    if (installAbortControllerRef.current) {
      installAbortControllerRef.current.abort();
      installAbortControllerRef.current = null;
    }
  };

  const scheduleAppReload = () => {
    if (reloadTimeoutRef.current !== null) {
      window.clearTimeout(reloadTimeoutRef.current);
    }
    reloadTimeoutRef.current = window.setTimeout(() => {
      reloadTimeoutRef.current = null;
      window.location.reload();
    }, 800);
  };

  // Abort pending requests and clear reload timer on unmount
  useEffect(() => {
    return () => {
      abortPendingRequests();
      if (reloadTimeoutRef.current !== null) {
        window.clearTimeout(reloadTimeoutRef.current);
        reloadTimeoutRef.current = null;
      }
    };
  }, []);

  // Reset internal state and abort in-flight requests whenever modal opens or closes
  useEffect(() => {
    abortPendingRequests();
    setFeedback(null);
    setShowConfirmRestore(false);
    setConfirmDeleteDb(null);
    setStagedUpload(null);
    setEditingDbId(null);
    setEditingName('');
    setIsDraggingOver(false);
    setIsProcessingFile(false);
    setActiveTab('library');
    setCatalogSearch('');
    setSelectedCatalogTag('Todos');
    setIsLoadingCatalog(false);
    setInstallingCatalogId(null);
    setIsOfflineTipOpen(false);
  }, [isOpen]);

  // Auto-dismiss floating success toast after 4s
  useEffect(() => {
    if (!feedback || feedback.type !== 'success') return;
    const timerId = window.setTimeout(() => {
      setFeedback((curr) => (curr === feedback ? null : curr));
    }, 4000);
    return () => window.clearTimeout(timerId);
  }, [feedback]);

  // Close offline tip popover on outside click
  useEffect(() => {
    if (!isOfflineTipOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (offlineTipRef.current && !offlineTipRef.current.contains(e.target as Node)) {
        setIsOfflineTipOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [isOfflineTipOpen]);

  // Load Hub catalog when Explorar tab is opened
  const loadCatalog = async () => {
    if (catalogAbortControllerRef.current) {
      catalogAbortControllerRef.current.abort();
      catalogAbortControllerRef.current = null;
    }
    const controller = new AbortController();
    catalogAbortControllerRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 15_000);

    setIsLoadingCatalog(true);
    setCatalogError(null);
    try {
      const items = await fetchHubCatalog(controller.signal);
      if (controller.signal.aborted || catalogAbortControllerRef.current !== controller) {
        return;
      }
      setCatalogItems(items);
      setSelectedCatalogId((prev) =>
        prev && items.some((item) => item.id === prev) ? prev : items[0]?.id ?? null
      );
    } catch (err: unknown) {
      if (controller.signal.aborted && !timedOut) {
        return;
      }
      const msg = timedOut
        ? 'Tempo limite esgotado ao carregar o catálogo.'
        : err instanceof Error
          ? err.message
          : 'Não foi possível carregar o catálogo.';
      setCatalogError(msg);
    } finally {
      window.clearTimeout(timeoutId);
      if (catalogAbortControllerRef.current === controller) {
        catalogAbortControllerRef.current = null;
        setIsLoadingCatalog(false);
      }
    }
  };

  useEffect(() => {
    if (!isOpen || activeTab !== 'explore') return;
    if (catalogItems.length === 0 && !isLoadingCatalog) {
      void loadCatalog();
    }
  }, [isOpen, activeTab]);

  // Prevent background scrolling when modal is open
  useEffect(() => {
    if (isOpen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [isOpen]);

  const catalogCategoryTags = useMemo(() => {
    const tags: string[] = ['Todos'];
    const seen = new Set<string>(['Todos']);
    for (const item of catalogItems) {
      const bank = item.bank?.trim();
      if (bank && !seen.has(bank)) {
        seen.add(bank);
        tags.push(bank);
      }
    }
    return tags;
  }, [catalogItems]);

  const filteredCatalogItems = useMemo(() => {
    const query = catalogSearch.trim().toLowerCase();
    return catalogItems.filter((item) => {
      if (selectedCatalogTag !== 'Todos' && item.bank?.trim() !== selectedCatalogTag) {
        return false;
      }
      if (!query) return true;
      const haystack = `${item.title} ${item.bank} ${item.year} ${item.description}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [catalogItems, catalogSearch, selectedCatalogTag]);

  const selectedCatalogItem = useMemo(() => {
    if (filteredCatalogItems.length === 0) return null;
    return (
      filteredCatalogItems.find((item) => item.id === selectedCatalogId) ||
      filteredCatalogItems[0]
    );
  }, [filteredCatalogItems, selectedCatalogId]);

  const totalAllQuestions = useMemo(
    () => countUniqueQuestions(databases.flatMap((d) => d.questions)),
    [databases]
  );

  const installedDbByCatalogId = useMemo(() => {
    const map = new Map<string, QuestionDatabase>();
    for (const item of catalogItems) {
      const matched = findInstalledDatabaseForCatalogItem(item, databases);
      if (matched) {
        map.set(item.id, matched);
      }
    }
    return map;
  }, [catalogItems, databases]);

  if (!isOpen) return null;

  const existingNames = databases.map(d => d.name);

  // Unified JSON / ZIP file processor for both manual selection and drag-and-drop
  const processJsonFile = async (file: File) => {
    if (!file) return;

    if (file.name.toLowerCase().endsWith('.zip')) {
      setIsProcessingFile(true);
      setFeedback(null);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => setTimeout(resolve, 0))
      );
      try {
        const imported = await importQuestionBankFromZip(file);
        const analysis = analyzeQuestionBankForNaming(
          imported.questions,
          imported.name || file.name,
          existingNames
        );
        const defaultChosenName = imported.name
          ? imported.name
          : analysis.isDuplicateName
            ? analysis.duplicateResolvedName
            : analysis.suggestedCompoundName;

        setStagedUpload({
          file,
          databaseId: imported.databaseId,
          rawQuestions: imported.questions,
          analysis,
          chosenName: defaultChosenName,
          activateNow: true,
        });
        setFeedback(null);
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        setFeedback({
          type: 'error',
          message: errorMsg || 'Falha ao processar pacote .zip.',
        });
      } finally {
        setIsProcessingFile(false);
      }
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        let parsed: any;
        try {
          parsed = JSON.parse(text);
        } catch {
          throw new Error('Arquivo de prova inválido.');
        }

        // 1. Check if this is a Full System Backup
        const isFullBackup = Boolean(
          parsed.memoriz_backup_version ||
          (parsed.databases && Array.isArray(parsed.databases) && parsed.databases.length > 0 && parsed.databases[0]?.questions) ||
          (parsed.question_bank && (parsed.answers || parsed.srs_items || parsed.statistics || parsed.simulados))
        );

        if (isFullBackup) {
          const res = LocalStorageManager.importFullBackup(text);
          if (res.success) {
            setFeedback({
              type: 'success',
              message: res.message + ' Recarregando a aplicação...',
            });
            onRestoreBackupSuccess();
            scheduleAppReload();
          } else {
            setFeedback({
              type: 'error',
              message: res.message,
            });
          }
          return;
        }

        // 2. Otherwise process as a Question Bank JSON
        let bank: Question[] = [];
        if (parsed.question_bank && Array.isArray(parsed.question_bank)) {
          bank = parsed.question_bank;
        } else if (Array.isArray(parsed)) {
          bank = parsed;
        } else if (parsed.questions && Array.isArray(parsed.questions)) {
          bank = parsed.questions;
        } else {
          throw new Error('O arquivo precisa conter uma prova válida ou ser um backup do aplicativo.');
        }

        if (bank.length === 0) {
          throw new Error('O arquivo carregado não contém questões válidas.');
        }

        // Normalize all incoming questions to Schema v2 (1.0.1)
        const normalizedBank = bank.map((q, idx) => normalizeQuestionToSchemaV2(q, idx + 1));

        // Run smart analyzer with 95% threshold
        const analysis = analyzeQuestionBankForNaming(normalizedBank, file.name, existingNames);
        const defaultChosenName = analysis.isDuplicateName
          ? analysis.duplicateResolvedName
          : analysis.suggestedCompoundName;

        setStagedUpload({
          file,
          rawQuestions: normalizedBank,
          analysis,
          chosenName: defaultChosenName,
          activateNow: true,
        });

        setFeedback(null);
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        setFeedback({
          type: 'error',
          message: errorMsg || 'Falha ao processar o arquivo de prova.',
        });
      }
    };
    reader.readAsText(file);
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processJsonFile(file);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Drag & Drop Handlers
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    if (e.dataTransfer.items && e.dataTransfer.items.length > 0) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      setIsDraggingOver(false);
      dragCounterRef.current = 0;
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    dragCounterRef.current = 0;

    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      const file = files[0];
      processJsonFile(file);
    }
  };

  const handleConfirmStagedUpload = () => {
    if (!stagedUpload) return;
    const finalName = stagedUpload.chosenName.trim() || 'Novo Caderno';

    onAddDatabase(
      {
        name: finalName,
        filename: stagedUpload.file.name,
        databaseId: stagedUpload.databaseId,
        questions: stagedUpload.rawQuestions,
      },
      stagedUpload.activateNow
    );

    setFeedback({
      type: 'success',
      message: `Caderno "${finalName}" adicionado à Biblioteca! (${stagedUpload.rawQuestions.length} questões)`,
    });
    setStagedUpload(null);
  };

  const handleInstallCatalogItem = async (item: HubCatalogItem) => {
    if (installingCatalogId || installAbortControllerRef.current) return;
    const controller = new AbortController();
    installAbortControllerRef.current = controller;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 45_000);

    setInstallingCatalogId(item.id);
    setFeedback(null);
    try {
      const response = await fetch(item.zipUrl, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`Falha ao baixar o caderno (HTTP ${response.status}).`);
      }
      const blob = await response.blob();
      if (controller.signal.aborted || installAbortControllerRef.current !== controller) {
        return;
      }
      const filename = extractFilenameFromUrl(item.zipUrl);
      const file = new File([blob], filename, { type: 'application/zip' });
      const imported = await importQuestionBankFromZip(file);
      if (controller.signal.aborted || installAbortControllerRef.current !== controller) {
        return;
      }

      onAddDatabase(
        {
          name: item.title || imported.name,
          filename,
          databaseId: imported.databaseId || item.id,
          catalog_version: item.version,
          questions: imported.questions,
        },
        false
      );

      void trackTelemetryEvent('feature_used', `hub_download:${item.id}`);

      setFeedback({
        type: 'success',
        message: `"${item.title}" adicionado à sua Biblioteca (${imported.questions.length} questões).`,
      });
    } catch (err: unknown) {
      if (controller.signal.aborted && !timedOut) {
        return;
      }
      const msg = timedOut
        ? 'Tempo limite esgotado ao baixar o caderno.'
        : err instanceof Error
          ? err.message
          : 'Não foi possível adicionar este caderno.';
      setFeedback({
        type: 'error',
        message: msg,
      });
    } finally {
      window.clearTimeout(timeoutId);
      if (installAbortControllerRef.current === controller) {
        installAbortControllerRef.current = null;
        setInstallingCatalogId(null);
      }
    }
  };

  const handleStartRename = (db: QuestionDatabase) => {
    setEditingDbId(db.id);
    setEditingName(db.name);
  };

  const handleSaveRename = (dbId: string) => {
    if (editingName.trim()) {
      onRenameDatabase(dbId, editingName.trim());
    }
    setEditingDbId(null);
    setEditingName('');
  };

  const handleExportSingleDatabase = (db: QuestionDatabase) => {
    try {
      const data = {
        schema_version: SCHEMA_V2_VERSION,
        title: 'Silenon Question Bank Schema v2',
        question_bank: db.questions.map((q, idx) => normalizeQuestionToSchemaV2(q, idx + 1)),
        database_info: {
          id: db.id,
          name: db.name,
          total_questions: db.questions.length,
          exported_at: new Date().toISOString(),
        }
      };
      const jsonStr = JSON.stringify(data, null, 2);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${db.name.toLowerCase().replace(/[^a-z0-9]+/gi, '_')}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    } catch {
      setFeedback({ type: 'error', message: 'Erro ao exportar banco individual.' });
    }
  };

  const handleExportFullBackup = () => {
    try {
      const allQ = databases.flatMap(d => d.questions);
      const jsonStr = LocalStorageManager.exportFullBackup(databases, allQ);
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const filename = LocalStorageManager.getFullBackupFilename();
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setFeedback({
        type: 'success',
        message: `Backup completo baixado (${filename}): inclui cadernos de questões, histórico de respostas e estatísticas.`,
      });
    } catch {
      setFeedback({
        type: 'error',
        message: 'Erro ao gerar arquivo de backup.',
      });
    }
  };

  const handleRestoreBackup = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = event.target?.result as string;
        const res = LocalStorageManager.importFullBackup(text);
        if (res.success) {
          setFeedback({
            type: 'success',
            message: res.message + ' Recarregando...',
          });
          onRestoreBackupSuccess();
          scheduleAppReload();
        } else {
          setFeedback({
            type: 'error',
            message: res.message,
          });
        }
      } catch {
        setFeedback({
          type: 'error',
          message: 'Arquivo de backup corrompido ou inválido.',
        });
      }
    };
    reader.readAsText(file);
    if (backupInputRef.current) backupInputRef.current.value = '';
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div 
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center theme-backdrop-vignette p-3 sm:p-4 overflow-y-auto"
    >
      <div 
        id="database-manager-card"
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
        className="theme-modal theme-modal-enter rounded-modal max-w-3xl w-full shadow-2xl relative my-auto max-h-[90vh] max-h-[90dvh] overflow-hidden flex flex-col"
      >
        {/* Drag & Drop Visual Overlay */}
        {isDraggingOver && (
          <div 
            id="drag-drop-modal-overlay"
            className="absolute inset-0 z-50 bg-surface/95 flex flex-col items-center justify-center p-6 border-2 border-dashed border-accent rounded-modal text-center pointer-events-none"
          >
            <div className="p-4 bg-accent text-accent-contrast rounded-pill mb-3 shadow-lg animate-bounce">
              <Upload className="w-8 h-8" />
            </div>
            <p className="text-base font-bold text-primary mb-1">
              Solte o arquivo de prova ou backup aqui
            </p>
            <p className="text-xs text-secondary max-w-sm leading-relaxed">
              O Silenon detecta automaticamente pacotes de prova (com imagens), cadernos de questões ou backups completos.
            </p>
          </div>
        )}

        {/* Modal Header (Fixed) */}
        <div className="p-4 sm:p-5 border-b border-border shrink-0 flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-2 theme-badge-accent rounded-control shrink-0">
              <Library className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-base sm:text-lg text-primary leading-tight">
                Biblioteca
              </h3>
              {showTips && (
                <p
                  onClick={() => setIsDisableTipsModalOpen(true)}
                  className="text-[11px] sm:text-xs text-muted hover:text-secondary transition-colors cursor-pointer select-none mt-0.5 leading-snug"
                  title="Clique para configurar a exibição de dicas"
                >
                  Gerencie seus cadernos locais e explore mais provas
                </p>
              )}
            </div>
          </div>
          <button 
            id="close-db-manager-btn"
            onClick={onClose}
            className="p-1.5 text-muted hover:text-primary rounded-control hover:bg-surface-subtle transition-colors cursor-pointer shrink-0"
            aria-label="Fechar Biblioteca"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Top Tabs: Biblioteca | Explorar */}
        <div
          role="tablist"
          aria-label="Seções da Biblioteca"
          className="relative z-10 px-4 sm:px-5 bg-surface flex items-center gap-5 shrink-0"
        >
          <button
            type="button"
            role="tab"
            id="tab-library-installed"
            aria-selected={activeTab === 'library'}
            onClick={() => setActiveTab('library')}
            className={`relative py-3 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'library'
                ? 'text-accent'
                : 'text-muted hover:text-primary'
            }`}
          >
            <Library className="w-3.5 h-3.5 shrink-0" />
            <span>Biblioteca</span>
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-pill bg-surface border border-border text-secondary min-w-[24px] text-center">
              {databases.length}
            </span>
            {activeTab === 'library' && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-accent rounded-pill" />
            )}
          </button>

          <button
            type="button"
            role="tab"
            id="tab-library-explore"
            aria-selected={activeTab === 'explore'}
            onClick={() => setActiveTab('explore')}
            className={`relative py-3 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
              activeTab === 'explore'
                ? 'text-accent'
                : 'text-muted hover:text-primary'
            }`}
          >
            <Compass className="w-3.5 h-3.5 shrink-0" />
            <span>Explorar</span>
            {activeTab === 'explore' && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-accent rounded-pill" />
            )}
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

        {/* Modal Body (Scrollable with containment) */}
        <div
          style={{ scrollbarGutter: 'auto' }}
          className="px-4 sm:px-6 pt-5 pb-8 overflow-y-auto overflow-x-hidden space-y-6 text-xs flex-1"
        >
          {/* Inline Feedback Alert (Errors only; Success renders as floating toast) */}
          {feedback && feedback.type === 'error' && (
            <div 
              className="p-3 rounded-control flex items-start gap-2.5 text-xs shrink-0 bg-danger-bg border border-danger-border text-danger"
            >
              <AlertCircle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
              <div className="flex-1">{feedback.message}</div>
            </div>
          )}
          
          {/* Processing File State */}
          {isProcessingFile && (
            <div className="p-4 rounded-card bg-surface-subtle border border-border flex items-center gap-3 text-xs text-primary animate-in fade-in duration-150">
              <RefreshCw className="w-4 h-4 text-accent animate-spin shrink-0" />
              <div className="min-w-0">
                <p className="font-semibold text-primary">
                  Processando pacote de prova e mídias...
                </p>
                <p className="text-[11px] text-secondary mt-0.5">
                  Descompactando questões e preparando armazenamento local sem travar a tela.
                </p>
              </div>
            </div>
          )}

          {activeTab === 'explore' ? (
            /* TAB 2: EXPLORAR (OCTOS-INSPIRED HUB) */
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="font-semibold text-sm text-primary">
                      Explorar mais cadernos
                    </h4>
                    {showTips && (
                      <div ref={offlineTipRef} className="relative inline-flex">
                        <button
                          type="button"
                          onClick={() => setIsOfflineTipOpen((prev) => !prev)}
                          aria-expanded={isOfflineTipOpen}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-pill bg-surface-subtle hover:bg-surface-hover border border-border text-[11px] text-secondary hover:text-primary transition-colors cursor-pointer"
                        >
                          <Info className="w-3 h-3 text-accent shrink-0" />
                          <span>Estudo offline</span>
                        </button>
                        {isOfflineTipOpen && (
                          <div
                            role="dialog"
                            aria-label="Como funciona o estudo offline"
                            className="absolute left-0 top-full mt-1.5 z-40 w-64 sm:w-72 p-3 rounded-card bg-surface border border-border shadow-xl text-[11px] text-secondary leading-relaxed space-y-1.5 animate-in fade-in duration-150"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-primary">
                                Armazenamento local e offline
                              </span>
                              <button
                                type="button"
                                onClick={() => setIsOfflineTipOpen(false)}
                                className="p-0.5 text-muted hover:text-primary cursor-pointer"
                                aria-label="Fechar explicação offline"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                            <p>
                              Cadernos baixados aqui são salvos junto com suas imagens no cache local do aparelho. Depois do download, você resolve questões e simulados normalmente sem internet.
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Simple text search */}
                <div className="relative w-full sm:w-64 shrink-0">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    aria-label="Buscar cadernos para explorar"
                    placeholder="Buscar por nome, banca ou ano..."
                    className="w-full pl-8 pr-7 py-1.5 theme-input placeholder:text-secondary/60 rounded-control text-xs"
                  />
                  {catalogSearch && (
                    <button
                      type="button"
                      onClick={() => setCatalogSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-muted hover:text-primary cursor-pointer"
                      aria-label="Limpar busca"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Category Filter Tags */}
              {!isLoadingCatalog && !catalogError && catalogCategoryTags.length > 1 && (
                <div
                  role="group"
                  aria-label="Filtrar cadernos por categoria"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {catalogCategoryTags.map((tag) => {
                    const isTagActive = selectedCatalogTag === tag;
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={isTagActive}
                        onClick={() => setSelectedCatalogTag(tag)}
                        className={`px-3 py-1 rounded-pill text-[11px] font-medium transition-colors cursor-pointer select-none ${
                          isTagActive
                            ? 'bg-accent text-accent-contrast font-semibold shadow-2xs'
                            : 'bg-surface-subtle text-secondary border border-border hover:text-primary hover:bg-surface-hover'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              )}

              {isLoadingCatalog ? (
                <div className="p-10 rounded-card border border-border bg-surface-subtle flex flex-col items-center justify-center gap-2.5 text-center">
                  <Loader2 className="w-5 h-5 text-accent animate-spin" />
                  <p className="text-xs text-secondary">Carregando catálogo de cadernos...</p>
                </div>
              ) : catalogError ? (
                <div className="p-6 rounded-card border border-danger-border bg-danger-bg text-center space-y-2.5">
                  <p className="text-xs font-medium text-danger">{catalogError}</p>
                  <button
                    type="button"
                    onClick={() => void loadCatalog()}
                    className="theme-btn-secondary px-3 py-1.5 rounded-control text-xs font-medium cursor-pointer"
                  >
                    Tentar novamente
                  </button>
                </div>
              ) : filteredCatalogItems.length === 0 ? (
                <div className="p-8 rounded-card border border-dashed border-border bg-surface-subtle text-center space-y-2">
                  <BookOpen className="w-5 h-5 text-muted mx-auto" />
                  <p className="text-xs font-semibold text-primary">Nenhum caderno encontrado</p>
                  {(catalogSearch || selectedCatalogTag !== 'Todos') && (
                    <button
                      type="button"
                      onClick={() => {
                        setCatalogSearch('');
                        setSelectedCatalogTag('Todos');
                      }}
                      className="text-xs text-accent hover:underline cursor-pointer"
                    >
                      Limpar filtros
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                  {/* Left: Selected Item Details Panel */}
                  {selectedCatalogItem && (() => {
                    const installedDb = installedDbByCatalogId.get(selectedCatalogItem.id);
                    const isInstallingThis = installingCatalogId === selectedCatalogItem.id;
                    const safeSourceUrl =
                      selectedCatalogItem.sourceUrl &&
                      /^https?:\/\//i.test(selectedCatalogItem.sourceUrl)
                        ? selectedCatalogItem.sourceUrl
                        : null;

                    return (
                      <div className="order-2 md:order-1 md:col-span-5 md:sticky md:top-0 p-4 rounded-card border border-border bg-surface-subtle space-y-4">
                        <div className="space-y-2">
                          <h5 className="font-bold text-sm text-primary leading-snug">
                            {selectedCatalogItem.title}
                          </h5>

                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="px-2.5 py-0.5 rounded-pill bg-surface border border-border text-secondary font-medium">
                              {selectedCatalogItem.bank}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-pill bg-surface border border-border text-secondary font-mono">
                              {selectedCatalogItem.year}
                            </span>
                            <span className="px-2.5 py-0.5 rounded-pill bg-surface border border-border text-secondary font-mono">
                              {selectedCatalogItem.questionCount} questões
                            </span>
                          </div>
                        </div>

                        <p className="text-xs text-secondary leading-relaxed">
                          {selectedCatalogItem.description}
                        </p>

                        <div className="space-y-2 pt-2 border-t border-border">
                          {installedDb ? (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectDatabase(installedDb.id);
                                setActiveTab('library');
                              }}
                              className="w-full py-2 px-3 rounded-control theme-btn-secondary font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5 text-success" />
                              <span>Disponível no aparelho — Abrir na Biblioteca</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(installingCatalogId)}
                              onClick={() => void handleInstallCatalogItem(selectedCatalogItem)}
                              className="w-full py-2 px-3 rounded-control theme-btn-accent font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              {isInstallingThis ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  <span>Baixando prova...</span>
                                </>
                              ) : (
                                <>
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Baixar prova</span>
                                </>
                              )}
                            </button>
                          )}

                          {safeSourceUrl && (
                            <a
                              href={safeSourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full py-2 px-3 rounded-control border border-border bg-surface hover:bg-surface-hover text-secondary hover:text-primary font-medium text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <span>Fonte oficial</span>
                              <ExternalLink className="w-3 h-3 text-muted" />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Right: Vertical List of Notebooks */}
                  <div className="order-1 md:order-2 md:col-span-7 flex flex-col gap-1.5">
                    {filteredCatalogItems.map((item) => {
                      const isSelected = selectedCatalogItem?.id === item.id;
                      const installedDb = installedDbByCatalogId.get(item.id);
                      const isInstalled = Boolean(installedDb);
                      const isInstallingThis = installingCatalogId === item.id;

                      return (
                        <div
                          key={item.id}
                          className={`px-3.5 py-2.5 rounded-card border transition-all flex items-center justify-between gap-3 ${
                            isSelected
                              ? 'bg-accent-subtle border-accent shadow-xs'
                              : 'bg-surface border-border hover:border-border-strong hover:bg-surface-subtle'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedCatalogId(item.id)}
                            aria-pressed={isSelected}
                            className="min-w-0 flex-1 text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-control"
                          >
                            <div className="font-semibold text-xs text-primary leading-snug truncate">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-muted truncate mt-0.5">
                              {item.bank} · {item.year}
                            </div>
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(installingCatalogId) && !isInstalled}
                            onClick={() => {
                              setSelectedCatalogId(item.id);
                              if (installedDb) {
                                onSelectDatabase(installedDb.id);
                                setActiveTab('library');
                              } else if (!installingCatalogId) {
                                void handleInstallCatalogItem(item);
                              }
                            }}
                            title={
                              isInstalled
                                ? 'Disponível no aparelho, abrir na Biblioteca'
                                : isInstallingThis
                                ? 'Baixando prova...'
                                : 'Baixar prova'
                            }
                            aria-label={
                              isInstalled
                                ? `${item.title} disponível no aparelho, abrir na Biblioteca`
                                : isInstallingThis
                                ? `Baixando ${item.title}`
                                : `Baixar ${item.title}`
                            }
                            className={`w-8 h-8 rounded-control border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                              isInstalled
                                ? 'bg-success-bg text-success border-success-border'
                                : isInstallingThis
                                ? 'bg-accent-subtle text-accent border-accent-subtle-border'
                                : 'bg-surface-subtle text-accent border-border hover:bg-accent hover:text-accent-contrast hover:border-accent'
                            }`}
                          >
                            {isInstalled ? (
                              <CheckCircle2 className="w-4 h-4" />
                            ) : isInstallingThis ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Download className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* TAB 1: BIBLIOTECA (CADERNOS INSTALADOS NO APARELHO) */
            <>
              {/* SECTION A: STAGED UPLOAD & NAMING */}
              {stagedUpload ? (
                <div className="p-4 bg-accent-subtle border border-accent/30 rounded-card space-y-3.5 animate-in fade-in slide-in-from-top-2 duration-200">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 rounded-control bg-accent text-accent-contrast">
                        <Tag className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="font-semibold text-sm text-primary">
                          Nomear Caderno
                        </h4>
                        <p className="text-[11px] text-secondary">
                          {stagedUpload.rawQuestions.length} questões detectadas no arquivo <span className="font-mono font-medium">{stagedUpload.file.name}</span>
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setStagedUpload(null)}
                      className="text-muted hover:text-primary p-1 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Name Input */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-medium text-secondary flex items-center justify-between">
                      <span>Nome de Identificação:</span>
                      <div className="flex items-center gap-2">
                        {stagedUpload.analysis.suggestedFilename !== stagedUpload.chosenName && (
                          <button
                            type="button"
                            onClick={() => setStagedUpload({ ...stagedUpload, chosenName: stagedUpload.analysis.suggestedFilename })}
                            className="text-[10px] text-accent hover:underline flex items-center gap-1 cursor-pointer"
                          >
                            <FolderOpen className="w-3 h-3" />
                            <span>Usar nome do arquivo</span>
                          </button>
                        )}
                        {stagedUpload.analysis.suggestedCompoundName !== stagedUpload.chosenName && (
                          <button
                            type="button"
                            onClick={() => setStagedUpload({ ...stagedUpload, chosenName: stagedUpload.analysis.suggestedCompoundName })}
                            className="text-[10px] text-accent hover:underline flex items-center gap-1 cursor-pointer"
                          >
                            <PenLine className="w-3 h-3" />
                            <span>Usar nome sugerido</span>
                          </button>
                        )}
                      </div>
                    </label>
                    <input
                      type="text"
                      value={stagedUpload.chosenName}
                      onChange={(e) => setStagedUpload({ ...stagedUpload, chosenName: e.target.value })}
                      placeholder="Ex: ENEM 2025 - Dia 2"
                      className="w-full px-3 py-2 theme-input placeholder:text-secondary/60 rounded-control text-xs"
                      autoFocus
                    />
                  </div>

                  {/* Auto-activate Option */}
                  <label className="flex items-center gap-2 text-xs text-secondary cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={stagedUpload.activateNow}
                      onChange={(e) => setStagedUpload({ ...stagedUpload, activateNow: e.target.checked })}
                      className="sr-only"
                    />
                    <span
                      className={`w-4 h-4 rounded-control border transition-colors flex items-center justify-center shrink-0 ${
                        stagedUpload.activateNow
                          ? 'bg-accent border-accent text-accent-contrast'
                          : 'bg-surface-subtle border-border-strong'
                      }`}
                    >
                      {stagedUpload.activateNow && <Check className="w-3 h-3" />}
                    </span>
                    <span>Filtrar e navegar neste caderno imediatamente após salvar</span>
                  </label>

                  {/* Staged Actions - Cancel on left, Save on right */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
                    <button
                      type="button"
                      onClick={() => setStagedUpload(null)}
                      className="theme-btn-secondary px-3 py-1.5 rounded-control cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmStagedUpload}
                      className="theme-btn-accent flex items-center gap-1.5 px-4 py-1.5 rounded-control font-medium transition-colors shadow-xs cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Salvar na Biblioteca</span>
                    </button>
                  </div>
                </div>
              ) : null}

              {/* SECTION B: LIST OF SAVED NOTEBOOKS */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="font-semibold text-sm text-primary">
                      Cadernos na Biblioteca
                    </h4>
                    {showTips && (
                      <p
                        onClick={() => setIsDisableTipsModalOpen(true)}
                        className="text-[11px] text-muted hover:text-secondary transition-colors cursor-pointer select-none mt-0.5 leading-relaxed max-w-xs sm:max-w-sm"
                        title="Clique para configurar a exibição de dicas"
                      >
                        Selecione um caderno individual para filtrar ou estude todos juntos
                      </p>
                    )}
                  </div>

                  {/* Upload Button */}
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,.zip"
                      onChange={handleFileSelected}
                      className="hidden"
                      id="upload-bank-input"
                    />
                    <button
                      id="add-json-bank-btn"
                      onClick={() => fileInputRef.current?.click()}
                      className="theme-btn-accent flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-control text-xs font-medium transition-colors shadow-xs cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span>Adicionar Prova</span>
                      <ExternalLink className="w-3 h-3 opacity-80 shrink-0" />
                    </button>
                  </div>
                </div>

                {/* In-app Delete Confirmation Banner with Cancel on the left */}
                {confirmDeleteDb && (
                  <div 
                    id="delete-confirmation-banner"
                    className="p-3.5 bg-danger-bg border border-danger-border rounded-card space-y-3 animate-in fade-in slide-in-from-top-1 duration-150"
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="p-1.5 bg-danger text-danger-contrast rounded-control shrink-0 mt-0.5">
                        <Trash2 className="w-4 h-4" />
                      </div>
                      <div className="flex-1 text-xs">
                        <p className="font-semibold text-danger text-sm">
                          Excluir o caderno &quot;{confirmDeleteDb.name}&quot;?
                        </p>
                        <p className="text-danger mt-1 leading-relaxed">
                          As <strong className="font-bold text-danger">{confirmDeleteDb.questions.length} questões</strong> deste caderno serão removidas do aplicativo. Esta ação não pode ser desfeita.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-danger-border">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteDb(null)}
                        className="theme-btn-secondary px-3 py-1.5 rounded-control text-xs font-medium transition-colors cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        id="confirm-delete-db-action-btn"
                        onClick={() => {
                          const dbToDelete = confirmDeleteDb;
                          onDeleteDatabase(dbToDelete.id);
                          setConfirmDeleteDb(null);
                          setFeedback({
                            type: 'success',
                            message: `Caderno "${dbToDelete.name}" (${dbToDelete.questions.length} questões) foi excluído com sucesso!`,
                          });
                        }}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 bg-danger hover:opacity-90 text-danger-contrast rounded-control text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Confirmar Exclusão</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Quick "Todos os Cadernos" Selection Banner */}
                {databases.length > 0 && (
                  <div 
                    onClick={() => onSelectDatabase('all')}
                    className={`p-3 rounded-card border flex items-center justify-between gap-2.5 cursor-pointer transition-all ${
                      activeDatabaseId === 'all'
                        ? 'bg-accent-subtle border-accent/40'
                        : 'bg-surface-subtle border-border hover:border-border-strong'
                    }`}
                  >
                    <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                      <Library className={`w-4 h-4 mt-0.5 sm:mt-0 shrink-0 ${activeDatabaseId === 'all' ? 'text-accent' : 'text-muted'}`} />
                      <div className="min-w-0">
                        <span className={`block ${activeDatabaseId === 'all' ? 'text-accent font-semibold text-xs' : 'text-primary font-semibold text-xs'}`}>
                          Todos os Cadernos
                        </span>
                        <span className="text-[10px] text-muted block mt-0.5">
                          Pesquise e resolva simultaneamente questões de todos os {databases.length} cadernos
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 shrink-0 ml-auto">
                      <span className="font-mono text-xs font-semibold px-2.5 py-0.5 rounded-pill bg-surface border border-border text-secondary">
                        {totalAllQuestions} questões
                      </span>
                      
                      {/* Interruptor Vivo para Todos os Cadernos */}
                      <LiveSwitch
                        id="switch-all-databases"
                        checked={activeDatabaseId === 'all'}
                        onChange={() => onSelectDatabase('all')}
                        title={activeDatabaseId === 'all' ? "Todos os cadernos ativos" : "Ativar todos os cadernos"}
                      />
                    </div>
                  </div>
                )}

                {/* Individual Notebooks Table or Empty State */}
                {databases.length === 0 ? (
                  <div className="p-8 text-center border-2 border-dashed border-border rounded-card space-y-3 bg-surface-subtle">
                    <div className="w-10 h-10 rounded-pill bg-surface border border-border flex items-center justify-center mx-auto text-muted">
                      <Database className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="font-semibold text-xs text-primary">
                        Nenhum caderno instalado
                      </p>
                      <p className="text-[11px] text-muted mt-0.5">
                        Adicione um arquivo de prova, explore o catálogo ou restaure os cadernos padrão
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        onClick={() => setActiveTab('explore')}
                        className="theme-btn-accent px-3 py-1.5 rounded-control text-xs font-medium cursor-pointer"
                      >
                        Explorar Cadernos
                      </button>
                      <button
                        onClick={() => fileInputRef.current?.click()}
                        className="theme-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 rounded-control text-xs font-medium cursor-pointer"
                      >
                        <span>Adicionar Prova</span>
                        <ExternalLink className="w-3 h-3 opacity-75 shrink-0" />
                      </button>
                      <button
                        disabled={isProcessingFile}
                        onClick={async () => {
                          setIsProcessingFile(true);
                          setFeedback(null);
                          try {
                            await onRestoreDefault();
                            setFeedback({
                              type: 'success',
                              message: 'Cadernos padrão (ENEM 2023, ENEM 2024 e ENEM 2025) restaurados com sucesso.',
                            });
                          } catch (err) {
                            const msg = err instanceof Error ? err.message : 'Erro desconhecido';
                            setFeedback({
                              type: 'error',
                              message: `Falha ao restaurar cadernos padrão: ${msg}`,
                            });
                          } finally {
                            setIsProcessingFile(false);
                          }
                        }}
                        className="theme-btn-secondary px-3 py-1.5 rounded-control text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        {isProcessingFile ? 'Restaurando...' : 'Restaurar Padrão'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-muted px-1">
                      <span className="font-medium text-[11px]">Cadernos instalados ({databases.length})</span>
                      {showTips && (
                        <span
                          onClick={() => setIsDisableTipsModalOpen(true)}
                          className="text-xs text-muted hover:text-secondary transition-colors cursor-pointer select-none"
                          title="Clique para configurar a exibição de dicas"
                        >
                          Arraste para o lado para excluir
                        </span>
                      )}
                    </div>

                    <div className="space-y-2">
                      {databases.map((db) => {
                        const isActive = activeDatabaseId === db.id;
                        const isEditing = editingDbId === db.id;

                        return (
                          <DatabaseRow
                            key={db.id}
                            db={db}
                            isActive={isActive}
                            isEditing={isEditing}
                            editingName={editingName}
                            setEditingName={setEditingName}
                            onSaveRename={handleSaveRename}
                            onCancelRename={() => setEditingDbId(null)}
                            onStartRename={handleStartRename}
                            onExport={handleExportSingleDatabase}
                            onSelect={() => onSelectDatabase(isActive ? 'all' : db.id)}
                            onTriggerDelete={(database) => setConfirmDeleteDb(database)}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* SECTION C: BACKUP & GLOBAL TOOLS */}
              <div className="pt-4 border-t border-border space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowConfirmRestore(true)}
                    className="flex items-center gap-1.5 text-xs text-muted hover:text-accent transition-colors cursor-pointer self-start sm:self-auto"
                    title="Restaurar cadernos padrão originais"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Restaurar estado original</span>
                  </button>

                  <div className="flex items-center gap-2 w-full sm:w-auto">
                    <input
                      ref={backupInputRef}
                      type="file"
                      accept=".json"
                      onChange={handleRestoreBackup}
                      className="hidden"
                      id="restore-backup-input"
                    />
                    <button
                      onClick={() => backupInputRef.current?.click()}
                      className="theme-btn-secondary flex-1 sm:flex-none px-2.5 py-1.5 rounded-control text-xs font-medium transition-colors text-center cursor-pointer whitespace-nowrap"
                      title="Importar backup completo da biblioteca (silenon-biblioteca-completa-YYYY-MM-DD.json)"
                    >
                      Importar
                    </button>
                    <button
                      onClick={handleExportFullBackup}
                      className="theme-btn-accent flex-1 sm:flex-none px-2.5 py-1.5 rounded-control text-xs font-medium transition-colors shadow-xs text-center cursor-pointer whitespace-nowrap"
                      title="Exportar cadernos de questões junto com o histórico de respostas e estatísticas (silenon-biblioteca-completa-YYYY-MM-DD.json)"
                    >
                      Exportar Backup Completo
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-muted leading-snug">
                  Exporta os cadernos de questões junto com o histórico de respostas e estatísticas (<span className="font-mono">silenon-biblioteca-completa-YYYY-MM-DD.json</span>).
                </p>

                {/* In-app Confirmation Banner for Restore */}
                {showConfirmRestore && (
                  <div className="p-3 bg-accent-subtle border border-accent/40 rounded-card flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs animate-in fade-in duration-150">
                    <div className="text-accent leading-snug">
                      Substituir todos os cadernos pelos <strong className="font-semibold">cadernos padrão (ENEM 2023, ENEM 2024 e ENEM 2025)</strong>?
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto shrink-0">
                      <button
                        type="button"
                        disabled={isProcessingFile}
                        onClick={() => setShowConfirmRestore(false)}
                        className="theme-btn-secondary px-2.5 py-1 rounded-control text-xs font-medium cursor-pointer disabled:opacity-50"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={isProcessingFile}
                        onClick={async () => {
                          setIsProcessingFile(true);
                          setFeedback(null);
                          try {
                            await onRestoreDefault();
                            setShowConfirmRestore(false);
                            setFeedback({
                              type: 'success',
                              message: 'Cadernos padrão (ENEM 2023, ENEM 2024 e ENEM 2025) restaurados com sucesso.',
                            });
                          } catch (err) {
                            const msg = err instanceof Error ? err.message : 'Erro desconhecido';
                            setFeedback({
                              type: 'error',
                              message: `Falha ao restaurar cadernos padrão: ${msg}`,
                            });
                          } finally {
                            setIsProcessingFile(false);
                          }
                        }}
                        className="px-3 py-1 bg-accent hover:opacity-90 text-accent-contrast rounded-control text-xs font-semibold shadow-xs cursor-pointer disabled:opacity-50"
                      >
                        {isProcessingFile ? 'Restaurando...' : 'Confirmar Restauração'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

        </div>

        {/* Modal Footer Centralizado com Contador de Provas e Questões */}
        <div className="relative z-10 p-3.5 sm:p-4 bg-surface flex items-center justify-center shrink-0">
          <div
            aria-hidden="true"
            className="absolute bottom-full inset-x-0 h-8 pointer-events-none"
            style={{
              background:
                'linear-gradient(to top, var(--theme-surface) 0%, transparent 100%)',
            }}
          />
          <span className="px-3 py-1 rounded-pill text-[11px] font-mono bg-surface-subtle text-secondary border border-border shrink-0 whitespace-nowrap">
            {databases.length} {databases.length === 1 ? 'prova' : 'provas'} • {totalAllQuestions} {totalAllQuestions === 1 ? 'questão' : 'questões'}
          </span>
        </div>
      </div>

      {/* Floating Success Toast Overlay (does not shift modal layout) */}
      {feedback && feedback.type === 'success' && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-[120] max-w-sm px-3.5 py-2.5 rounded-card bg-success-bg border border-success-border text-success shadow-xl flex items-start gap-2.5 text-xs animate-in fade-in slide-in-from-bottom-2 duration-150"
        >
          <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />
          <div className="flex-1 leading-snug font-medium">{feedback.message}</div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-0.5 text-success/75 hover:text-success cursor-pointer shrink-0"
            aria-label="Fechar aviso"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <DisableTipsModal
        isOpen={isDisableTipsModalOpen}
        onClose={() => setIsDisableTipsModalOpen(false)}
      />
    </div>,
    document.body
  );
};
