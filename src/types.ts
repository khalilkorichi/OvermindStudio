export type ViewKey =
  | "dashboard"
  | "clients"
  | "organizer"
  | "reviews"
  | "favorites"
  | "recents"
  | "cleaner"
  | "templates"
  | "settings";

export type ThemeMode = "dark" | "light" | "system";
export type AccentColor = "indigo" | "blue" | "emerald" | "violet" | "rose" | "amber";
export type UiScale = "compact" | "normal" | "comfortable";

export interface ClientRecord {
  id: string;
  name: string;
  code: string;
  root_path: string;
  logo_path: string;
  created_at: string;
  last_accessed: string;
}

export interface FavoriteRecord {
  id: string;
  title: string;
  path: string;
  type: "folder" | "file";
  client_name: string;
  added_at: string;
}

export interface RecentRecord {
  type: "client" | "month" | "project" | "folder" | "file" | string;
  title: string;
  path: string;
  timestamp: string;
}

export interface PublicSettings {
  master_clients_path: string;
  default_template_path: string;
  has_gemini_api_key: boolean;
  gemini_api_key_masked: string;
  gemini_model: string;
  theme: ThemeMode;
  accent_color: AccentColor;
  ui_scale: UiScale;
  safe_delete_default: boolean;
  auto_check_updates: boolean;
  auto_backup_before_update: boolean;
  update_repo: string;
  has_github_token: boolean;
  github_token_masked: string;
  last_update_check: string;
  data_dir: string;
  app_version: string;
}

export interface SettingsPatch {
  master_clients_path?: string;
  default_template_path?: string;
  gemini_api_key?: string;
  clear_gemini_api_key?: boolean;
  gemini_model?: string;
  theme?: ThemeMode;
  accent_color?: AccentColor;
  ui_scale?: UiScale;
  safe_delete_default?: boolean;
  auto_check_updates?: boolean;
  auto_backup_before_update?: boolean;
  update_repo?: string;
  github_token?: string;
  clear_github_token?: boolean;
}

export interface DataStats {
  clients_count: number;
  favorites_count: number;
  recents_count: number;
  tags_count: number;
  data_dir: string;
  db_size_bytes: number;
}

export interface BackupManifest {
  id: string;
  created_at: string;
  app_version: string;
  reason: string;
  templates_count: number;
  size_bytes: number;
  size_human: string;
  path: string;
}

export interface UpdateCheckResult {
  current_version: string;
  latest_version: string;
  update_available: boolean;
  release_name: string;
  release_notes: string;
  published_at: string;
  download_url: string;
  asset_name: string;
  asset_size_bytes: number;
  asset_size_human: string;
  expected_sha256: string | null;
  html_url: string;
  source_type: "github" | "local";
}

export interface UpdateProgressPayload {
  stage: "backing_up" | "downloading" | "verifying" | "installing" | string;
  percent: number;
  downloaded_bytes: number;
  total_bytes: number;
  message: string;
}

export interface UpdateResultRecord {
  status: "success" | "failed" | string;
  from_version: string;
  to_version: string;
  error: string | null;
  timestamp: string;
}

export interface ReviewDesignItem {
  id: string;
  client_id: string;
  client_name: string;
  client_root: string;
  filename: string;
  filepath: string;
  relative_folder: string;
  extension: string;
  size_bytes: number;
  modified_at: string;
  width: number | null;
  height: number | null;
  is_image: boolean;
  auto_tag: string;
  auto_tag_color: string;
  custom_tag: string | null;
  display_tag: string;
  display_tag_color: string;
}

export interface DashboardSummary {
  clients_count: number;
  pending_reviews_count: number;
  favorites_count: number;
  temp_total_bytes: number;
  temp_folders_count: number;
  pending_reviews: ReviewDesignItem[];
  recents: RecentRecord[];
}

export interface TempFolderItem {
  client_id: string;
  client_name: string;
  folder_path: string;
  relative_path: string;
  file_count: number;
  size_bytes: number;
  size_human: string;
}

export interface CleanResult {
  deleted_entries: number;
  failed_entries: number;
  freed_bytes: number;
  errors: string[];
}

export interface TemplateInfo {
  id: string;
  name: string;
  path: string;
  folder_count: number;
  is_builtin: boolean;
}

export interface TemplatePreview {
  name: string;
  folders: string[];
  ascii_tree: string;
}

export interface RenamerOptions {
  master_dir: string;
  strip_prefix: boolean;
  separator: string;
  padding: string;
  sort_order: "oldest" | "newest";
  start_number: number;
}

export interface RenamerItem {
  id: string;
  original_name: string;
  original_path: string;
  earliest_timestamp: number;
  earliest_date_str: string;
  proposed_name: string;
  proposed_path: string;
  status: "pending" | "same" | "conflict";
  selected: boolean;
}

export interface RenameExecutionResult {
  renamed_count: number;
  synced_records: number;
  errors: string[];
}

export interface ScannedFile {
  id: string;
  filename: string;
  source_path: string;
  relative_path: string;
  extension: string;
  size_bytes: number;
  size_human: string;
  is_image: boolean;
  detected_year: number;
  detected_month: number;
}

export interface ScannedClientFolder {
  name: string;
  folder_path: string;
  file_count: number;
  total_size_bytes: number;
  total_size_human: string;
  files: ScannedFile[];
}

export interface PlannedFileMove {
  id: string;
  filename: string;
  clean_name: string;
  source_path: string;
  extension: string;
  size_bytes: number;
  size_human: string;
  is_image: boolean;
  target_rel_folder: string;
  action: "COPY" | "MOVE" | "SKIP";
  semantic_meaning: string;
  user_modified: boolean;
}

export interface MigrationPlan {
  client_name: string;
  source_root: string;
  target_root: string;
  global_mode: "COPY" | "MOVE";
  cleanup_empty_dirs: boolean;
  ai_summary: string;
  precreated_folders: string[];
  items: PlannedFileMove[];
}

export interface MigrationProgressPayload {
  current: number;
  total: number;
  current_file: string;
  percent: number;
}

export interface MigrationExecutionResult {
  session_id: string;
  target_root: string;
  source_root: string;
  is_in_place: boolean;
  succeeded: number;
  unchanged: number;
  skipped: number;
  failed: number;
  cleaned_empty_dirs: number;
  can_undo: boolean;
  log_path: string;
  errors: string[];
}

export interface UndoSessionSummary {
  session_id: string;
  client_name: string;
  source_root: string;
  created_at: string;
  moved_count: number;
}

export interface UndoExecutionResult {
  session_id: string;
  restored_count: number;
  failed_count: number;
  cleaned_new_dirs: number;
  errors: string[];
}

export interface LeftoverFolderCandidate {
  folder_path: string;
  relative_path: string;
  is_verified_empty: boolean;
  remaining_real_files: number;
  remaining_file_names: string[];
  os_junk_files: string[];
  nested_dirs_count: number;
}

export interface LeftoverCleanupResult {
  deleted_count: number;
  skipped_non_empty: number;
  errors: string[];
}

export interface ApproveBatchResult {
  approved_count: number;
  failed_count: number;
  errors: string[];
}

export interface ToastMessage {
  id: string;
  message: string;
  level: "info" | "success" | "warning" | "error";
}
