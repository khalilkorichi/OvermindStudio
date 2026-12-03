import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AiCostEstimate,
  ApproveBatchResult,
  BackupManifest,
  CleanResult,
  ClientDetails,
  ClientRecord,
  ClientYearMonth,
  DashboardSummary,
  DataStats,
  DeliveryZipResult,
  DuplicateGroup,
  FavoriteRecord,
  LeftoverCleanupResult,
  LeftoverFolderCandidate,
  MigrationExecutionResult,
  MigrationPlan,
  OrganizerRule,
  PlannedFileMove,
  PublicSettings,
  RecentRecord,
  RenameExecutionResult,
  RenamerItem,
  RenamerOptions,
  ReviewDesignItem,
  ReviewMeta,
  ScannedClientFolder,
  SettingsPatch,
  SocialExportResult,
  TaskRecord,
  TempFolderItem,
  TemplateInfo,
  TemplatePreview,
  TimeEntryRecord,
  UndoExecutionResult,
  UndoSessionSummary,
  UpdateCheckResult,
  UpdateResultRecord,
} from "./types";

export const api = {
  // Dialog pickers
  pickFolder: async (title = "اختر مجلداً"): Promise<string | null> => {
    const res = await open({ directory: true, multiple: false, title });
    return typeof res === "string" ? res : null;
  },
  pickFile: async (
    title = "اختر ملفاً",
    filters?: { name: string; extensions: string[] }[]
  ): Promise<string | null> => {
    const res = await open({ directory: false, multiple: false, title, filters });
    return typeof res === "string" ? res : null;
  },

  // Dashboard
  getDashboardSummary: (forceRefresh = false) =>
    invoke<DashboardSummary>("get_dashboard_summary", { forceRefresh }),

  // Clients
  listClients: () => invoke<ClientRecord[]>("list_clients"),
  getClientYearsMonths: (clientRoot: string) =>
    invoke<ClientYearMonth[]>("get_client_years_months", { clientRoot }),
  getClientDetails: (clientId: string) =>
    invoke<ClientDetails>("get_client_details", { clientId }),
  createClient: (args: {
    baseDir: string;
    name: string;
    code: string;
    logoPath: string;
    createBrand: boolean;
  }) => invoke<ClientRecord>("create_client", args),
  registerExistingClientFolder: (folderPath: string) =>
    invoke<ClientRecord>("register_existing_client_folder", { folderPath }),
  deleteClient: (clientId: string, deleteFromDisk: boolean, permanent: boolean) =>
    invoke<void>("delete_client", { clientId, deleteFromDisk, permanent }),
  createClientMonth: (args: {
    clientId: string;
    clientRoot: string;
    clientName: string;
    year: number;
    month: number;
  }) => invoke<string>("create_client_month", args),
  createClientProject: (args: {
    clientId: string;
    clientRoot: string;
    clientName: string;
    year: number;
    month: number;
    projectName: string;
  }) => invoke<string>("create_client_project", args),
  ensureClientBrandAssets: (clientId: string, clientRoot: string) =>
    invoke<string>("ensure_client_brand_assets", { clientId, clientRoot }),
  openClientFolder: (clientId: string, clientName: string, clientRoot: string) =>
    invoke<void>("open_client_folder", { clientId, clientName, clientRoot }),

  // Favorites & Recents
  listFavorites: () => invoke<FavoriteRecord[]>("list_favorites"),
  addFavoritePath: (path: string, clientName?: string) =>
    invoke<FavoriteRecord>("add_favorite_path", { path, clientName }),
  deleteFavorite: (favId: string, deleteFromDisk: boolean, permanent: boolean) =>
    invoke<void>("delete_favorite", { favId, deleteFromDisk, permanent }),
  listRecents: () => invoke<RecentRecord[]>("list_recents"),
  clearRecents: () => invoke<void>("clear_recents"),

  // Review Board
  scanReviews: () => invoke<ReviewDesignItem[]>("scan_reviews"),
  approveReviewFile: (filepath: string) =>
    invoke<string>("approve_review_file", { filepath }),
  approveReviewBatch: (filepaths: string[]) =>
    invoke<ApproveBatchResult>("approve_review_batch", { filepaths }),
  undoApproveReviewFile: (approvedPath: string, originalPath: string) =>
    invoke<string>("undo_approve_review_file", { approvedPath, originalPath }),
  updateReviewStatus: (filepath: string, status: string, note: string) =>
    invoke<ReviewMeta>("update_review_status", { filepath, status, note }),
  setReviewTag: (filepath: string, tag: string | null) =>
    invoke<void>("set_review_tag", { filepath, tag }),
  exportClientDeliveryZip: (args: {
    clientRoot: string;
    clientCode: string;
    clientName: string;
    outputDir?: string;
  }) => invoke<DeliveryZipResult>("export_client_delivery_zip", args),
  exportSocialVariants: (filepath: string, ratios: string[], addWatermark: boolean) =>
    invoke<SocialExportResult>("export_social_variants", { filepath, ratios, addWatermark }),

  // Temp Cleaner
  scanTempFolders: () => invoke<TempFolderItem[]>("scan_temp_folders"),
  cleanSingleTemp: (folderPath: string, useRecycleBin: boolean) =>
    invoke<CleanResult>("clean_single_temp", { folderPath, useRecycleBin }),
  cleanAllTemps: (folderPaths: string[], useRecycleBin: boolean) =>
    invoke<CleanResult>("clean_all_temps", { folderPaths, useRecycleBin }),

  // Templates
  getTemplates: () => invoke<TemplateInfo[]>("get_templates"),
  getTemplatePreview: (templatePath: string) =>
    invoke<TemplatePreview>("get_template_preview", { templatePath }),
  generateFromTemplate: (templatePath: string, targetDir: string) =>
    invoke<number>("generate_from_template", { templatePath, targetDir }),
  createCustomTemplate: (name: string, yamlContent: string) =>
    invoke<TemplateInfo>("create_custom_template", { name, yamlContent }),

  // Chronological Renamer
  planChronologicalRenames: (opts: RenamerOptions) =>
    invoke<RenamerItem[]>("plan_chronological_renames", { opts }),
  validateRenamerItems: (items: RenamerItem[]) =>
    invoke<RenamerItem[]>("validate_renamer_items", { items }),
  runChronologicalRenames: (items: RenamerItem[]) =>
    invoke<RenameExecutionResult>("run_chronological_renames", { items }),

  // AI Smart Organizer
  getGeminiModels: () => invoke<string[]>("get_gemini_models"),
  scanOrganizerPath: (dirPath: string, mode: "MASTER" | "SINGLE") =>
    invoke<ScannedClientFolder[]>("scan_organizer_path", { dirPath, mode }),
  buildOrganizerPlan: (client: ScannedClientFolder, globalMode: "COPY" | "MOVE") =>
    invoke<MigrationPlan>("build_organizer_plan", { client, globalMode }),
  detectOrganizerDuplicates: (items: PlannedFileMove[]) =>
    invoke<DuplicateGroup[]>("detect_organizer_duplicates", { items }),
  estimateOrganizerAiCost: (plan: MigrationPlan) =>
    invoke<AiCostEstimate>("estimate_organizer_ai_cost", { plan }),
  listOrganizerRules: () => invoke<OrganizerRule[]>("list_organizer_rules"),
  saveOrganizerRules: (rules: OrganizerRule[]) =>
    invoke<OrganizerRule[]>("save_organizer_rules", { rules }),

  // Tasks & Time Tracker
  listTasks: () => invoke<TaskRecord[]>("list_tasks"),
  upsertTask: (task: TaskRecord) => invoke<TaskRecord>("upsert_task", { task }),
  deleteTask: (taskId: string) => invoke<void>("delete_task", { taskId }),
  listTimeEntries: () => invoke<TimeEntryRecord[]>("list_time_entries"),
  addTimeEntry: (entry: TimeEntryRecord) =>
    invoke<TimeEntryRecord>("add_time_entry", { entry }),
  deleteTimeEntry: (entryId: string) =>
    invoke<void>("delete_time_entry", { entryId }),
  analyzeOrganizerWithAi: (plan: MigrationPlan) =>
    invoke<MigrationPlan>("analyze_organizer_with_ai", { plan }),
  executeOrganizerPlan: (plan: MigrationPlan) =>
    invoke<MigrationExecutionResult>("execute_organizer_plan", { plan }),
  getLatestUndoSession: (sourceRoot: string) =>
    invoke<UndoSessionSummary | null>("get_latest_undo_session", { sourceRoot }),
  undoOrganizerMigration: (sessionId: string) =>
    invoke<UndoExecutionResult>("undo_organizer_migration", { sessionId }),
  scanOrganizerLeftovers: (sourceRoot: string, sessionId?: string) =>
    invoke<LeftoverFolderCandidate[]>("scan_organizer_leftovers", { sourceRoot, sessionId }),
  deleteOrganizerLeftovers: (args: {
    sourceRoot: string;
    folderPaths: string[];
    useRecycleBin: boolean;
    sessionId?: string;
  }) => invoke<LeftoverCleanupResult>("delete_organizer_leftovers", args),
  runPostMigrationAction: (sourceRoot: string, action: "KEEP" | "ARCHIVE" | "RECYCLE") =>
    invoke<string>("run_post_migration_action", { sourceRoot, action }),
  testGeminiApi: (apiKeyOverride?: string, modelOverride?: string) =>
    invoke<string>("test_gemini_api", { apiKeyOverride, modelOverride }),

  // Settings, Backups & Auto-Updater
  getSettings: () => invoke<PublicSettings>("get_settings"),
  saveSettings: (patch: SettingsPatch) => invoke<PublicSettings>("save_settings", { patch }),
  getDataStats: () => invoke<DataStats>("get_data_stats"),
  getBackups: () => invoke<BackupManifest[]>("get_backups"),
  createBackupNow: (reason?: string) => invoke<BackupManifest>("create_backup_now", { reason }),
  restoreBackupById: (backupId: string) => invoke<string>("restore_backup_by_id", { backupId }),
  deleteBackupById: (backupId: string) => invoke<void>("delete_backup_by_id", { backupId }),
  checkAppUpdates: (repoOverride?: string) =>
    invoke<UpdateCheckResult>("check_app_updates", { repoOverride }),
  installAppUpdate: (info: UpdateCheckResult) =>
    invoke<string>("install_app_update", { info }),
  takeLastUpdateStatus: () =>
    invoke<UpdateResultRecord | null>("take_last_update_status"),

  // Shell & Media
  openPath: (path: string) => invoke<void>("open_path", { path }),
  revealPath: (path: string) => invoke<void>("reveal_path", { path }),
  getThumbnail: (filepath: string, maxSize = 144) =>
    invoke<string>("get_thumbnail", { filepath, maxSize }),
};

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export const ARABIC_MONTHS: { num: number; label: string }[] = [
  { num: 1, label: "01 - يناير (January)" },
  { num: 2, label: "02 - فبراير (February)" },
  { num: 3, label: "03 - مارس (March)" },
  { num: 4, label: "04 - أبريل (April)" },
  { num: 5, label: "05 - مايو (May)" },
  { num: 6, label: "06 - يونيو (June)" },
  { num: 7, label: "07 - يوليو (July)" },
  { num: 8, label: "08 - أغسطس (August)" },
  { num: 9, label: "09 - سبتمبر (September)" },
  { num: 10, label: "10 - أكتوبر (October)" },
  { num: 11, label: "11 - نوفمبر (November)" },
  { num: 12, label: "12 - ديسمبر (December)" },
];
