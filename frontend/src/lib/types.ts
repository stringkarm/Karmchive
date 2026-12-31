export type ThemeMode = "light" | "dark" | "system";
export type AccentColor = "walnut" | "terracotta" | "sage" | "slate";
export type LayoutDensity = "comfortable" | "compact";

export interface DashboardWidgetConfig {
  id: string;
  label: string;
  visible: boolean;
  order: number;
}

export interface UserProfile {
  display_name: string;
  bio: string | null;
  birthday: string | null;
  location_label: string | null;
  has_avatar: boolean;
  avatar_url: string | null;
}

export interface UserPreferences {
  theme: ThemeMode;
  accent_color: AccentColor;
  layout_density: LayoutDensity;
  language: string;
  date_format: string;
  time_format: "12h" | "24h";
  timezone: string;
  archive_default_private: boolean;
  location_tracking_enabled: boolean;
  dashboard_widgets: DashboardWidgetConfig[];
  notification_preferences: Record<string, boolean>;
}

export interface StorageSummary {
  used_bytes: number;
  quota_bytes: number;
  used_percentage: number;
}

export interface User {
  id: string;
  email: string;
  role: "user" | "admin";
  is_active: boolean;
  email_verified: boolean;
  email_verified_at: string | null;
  totp_enabled: boolean;
  storage: StorageSummary;
  profile: UserProfile;
  preferences: UserPreferences;
  created_at: string;
}

export interface AuthTokenResponse {
  requires_2fa: boolean;
  access_token: string | null;
  refresh_token: string | null;
  token_type: string;
  expires_in: number | null;
  challenge_token: string | null;
  user: User | null;
}

export interface SessionInfo {
  id: string;
  device_name: string;
  device_type: string;
  browser: string;
  os: string;
  ip_address: string | null;
  last_active_at: string;
  created_at: string;
  expires_at: string;
  is_current: boolean;
}

export interface ActivityLog {
  id: string;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  summary: string;
  metadata_json: Record<string, unknown>;
  ip_address: string | null;
  created_at: string;
}

export interface DashboardStats {
  photos_count: number;
  videos_count: number;
  albums_count: number;
  journal_entries_count: number;
  upcoming_events_count: number;
  saved_places_count: number;
  people_count: number;
  documents_count: number;
  total_memories: number;
}

export interface DashboardResponse {
  stats: DashboardStats;
  storage: StorageSummary;
  widgets: DashboardWidgetConfig[];
  recent_photos: Record<string, unknown>[];
  recent_videos: Record<string, unknown>[];
  recent_journals: Record<string, unknown>[];
  upcoming_events: Record<string, unknown>[];
  recent_albums: Record<string, unknown>[];
  recent_places: Record<string, unknown>[];
  memory_of_the_day: Record<string, unknown> | null;
  on_this_day: Record<string, unknown>[];
  recent_activity: ActivityLog[];
}

export interface TwoFactorSetupResponse {
  secret: string;
  otpauth_uri: string;
  qr_code_data_uri: string;
}

export interface MediaItem {
  id: string;
  media_type: "photo" | "video";
  original_filename: string;
  mime_type: string;
  file_size_bytes: number;
  thumbnail_size_bytes: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  caption: string | null;
  description: string | null;
  tags: string[];
  taken_at: string | null;
  location_label: string | null;
  is_favorite: boolean;
  album_ids: string[];
  thumbnail_url: string | null;
  preview_url: string | null;
  original_url: string;
  download_url: string;
  created_at: string;
  updated_at: string;
}

export interface MediaListResponse {
  items: MediaItem[];
  total: number;
  available_tags: string[];
}

export interface Album {
  id: string;
  title: string;
  description: string | null;
  category: string;
  cover_media_id: string | null;
  cover_url: string | null;
  event_date: string | null;
  location_label: string | null;
  tags: string[];
  is_favorite: boolean;
  media_count: number;
  created_at: string;
  updated_at: string;
}

export interface AlbumDetail extends Album {
  media: MediaItem[];
}

export interface TrashItem {
  id: string;
  item_type: "photo" | "video" | "album" | "journal" | "document";
  title: string;
  subtitle: string | null;
  file_size_bytes: number;
  thumbnail_url: string | null;
  deleted_at: string;
  days_remaining: number;
}

export interface TrashListResponse {
  items: TrashItem[];
  total: number;
  retention_days: number;
}

export interface SearchResponse {
  query: string;
  media: MediaItem[];
  albums: Album[];
  journals: JournalEntry[];
  events: CalendarEvent[];
  people: Person[];
  places: SavedPlace[];
  documents: DocumentItem[];
  total: number;
  available_tags: string[];
}

export interface ImportantDateItem {
  label: string;
  date: string;
}

export interface Person {
  id: string;
  name: string;
  relationship_label: string | null;
  birthday: string | null;
  important_dates: ImportantDateItem[];
  notes: string | null;
  tags: string[];
  has_avatar: boolean;
  avatar_url: string | null;
  is_favorite: boolean;
  media_count: number;
  albums_count: number;
  created_at: string;
  updated_at: string;
}

export interface PersonDetail extends Person {
  media: MediaItem[];
  albums: Album[];
}

export interface SavedPlace {
  id: string;
  name: string;
  description: string | null;
  address_label: string | null;
  latitude: number | null;
  longitude: number | null;
  has_visited: boolean;
  visited_date: string | null;
  travel_notes: string | null;
  travel_collection: string | null;
  tags: string[];
  is_favorite: boolean;
  media_count: number;
  cover_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface PlaceDetail extends SavedPlace {
  media: MediaItem[];
}

export interface PlaceListResponse {
  items: SavedPlace[];
  collections: string[];
}

export interface FutureLetter {
  id: string;
  title: string;
  unlock_date: string;
  written_date: string;
  opened_at: string | null;
  is_locked: boolean;
  days_until_unlock: number;
  tags: string[];
  is_favorite: boolean;
  attachments_count: number;
  body_html: string | null;
  body_text: string | null;
  media: MediaItem[];
  created_at: string;
  updated_at: string;
}

export interface DocumentItem {
  id: string;
  title: string;
  original_filename: string;
  mime_type: string;
  category: string;
  description: string | null;
  tags: string[];
  file_size_bytes: number;
  is_sensitive: boolean;
  is_encrypted: boolean;
  is_favorite: boolean;
  preview_url: string;
  download_url: string;
  created_at: string;
  updated_at: string;
}

export interface DocumentListResponse {
  items: DocumentItem[];
  total: number;
  available_tags: string[];
  categories: string[];
}

export type VaultCategory = "login" | "recovery_codes" | "secure_note" | "card" | "identity" | "other";

export interface VaultConfigResponse {
  initialized: boolean;
  user_id: string;
  item_count: number;
  kdf_algorithm: string | null;
  kdf_iterations: number | null;
  kdf_salt_b64: string | null;
  wrapped_key_passphrase_b64: string | null;
  wrapped_key_passphrase_iv_b64: string | null;
  recovery_salt_b64: string | null;
  wrapped_key_recovery_b64: string | null;
  wrapped_key_recovery_iv_b64: string | null;
  key_verifier_ciphertext_b64: string | null;
  key_verifier_iv_b64: string | null;
  auto_lock_minutes: number;
  crypto_version: number;
}

export interface VaultItemEncrypted {
  id: string;
  category: VaultCategory;
  ciphertext_b64: string;
  iv_b64: string;
  crypto_version: number;
  is_favorite: boolean;
  created_at: string;
  updated_at: string;
}

export interface VaultDecryptedPayload {
  title: string;
  username?: string;
  password?: string;
  url?: string;
  recovery_codes?: string;
  notes?: string;
}

export interface VaultItemDecrypted extends VaultItemEncrypted {
  payload: VaultDecryptedPayload;
  decryptError?: boolean;
}

export type CalendarEventType =
  | "birthday"
  | "anniversary"
  | "special_occasion"
  | "reminder"
  | "deadline"
  | "travel"
  | "milestone"
  | "note";

export interface JournalEntry {
  id: string;
  title: string;
  content_html: string;
  content_text: string;
  word_count: number;
  entry_date: string;
  mood: string | null;
  prompt_used: string | null;
  tags: string[];
  location_label: string | null;
  is_private: boolean;
  is_favorite: boolean;
  is_draft: boolean;
  media: MediaItem[];
  created_at: string;
  updated_at: string;
}

export interface JournalListResponse {
  items: JournalEntry[];
  total: number;
  available_tags: string[];
  moods_summary: Record<string, number>;
}

export interface CalendarEvent {
  id: string;
  title: string;
  description: string | null;
  event_type: CalendarEventType;
  event_date: string;
  end_date: string | null;
  event_time: string | null;
  is_all_day: boolean;
  is_recurring_yearly: boolean;
  location_label: string | null;
  tags: string[];
  color: string;
  is_favorite: boolean;
  created_at: string;
  updated_at: string;
}

export interface UpcomingEvent {
  event: CalendarEvent;
  occurrence_date: string;
  days_until: number;
  years_count: number | null;
}

export interface CalendarDaySummary {
  date: string;
  photos_count: number;
  videos_count: number;
  journals_count: number;
  events_count: number;
  total_count: number;
  event_types: string[];
  sample_thumbnail_url: string | null;
}

export interface CalendarSummaryResponse {
  start_date: string;
  end_date: string;
  days: Record<string, CalendarDaySummary>;
}

export interface CalendarDayDetail {
  date: string;
  photos: MediaItem[];
  videos: MediaItem[];
  journals: JournalEntry[];
  events: CalendarEvent[];
}

export interface OnThisDayYearGroup {
  year: number;
  years_ago: number;
  photos: MediaItem[];
  videos: MediaItem[];
  journals: JournalEntry[];
  events: CalendarEvent[];
}

export interface OnThisDayResponse {
  target_date: string;
  groups: OnThisDayYearGroup[];
  total_memories: number;
}

export interface TimelineItem {
  id: string;
  item_type: "photo" | "video" | "journal" | "event";
  item_date: string;
  sort_timestamp: number;
  title: string;
  subtitle: string | null;
  location_label: string | null;
  tags: string[];
  is_favorite: boolean;
  thumbnail_url: string | null;
  media: MediaItem | null;
  journal_mood: string | null;
  event_type: string | null;
}

export interface TimelineBucket {
  key: string;
  label: string;
  count: number;
  items: TimelineItem[];
}

export interface TimelineResponse {
  granularity: "day" | "month" | "year";
  total: number;
  available_years: number[];
  buckets: TimelineBucket[];
}

export type RecapPeriodType = "monthly" | "yearly" | "custom";

export interface RecapStats {
  total_photos: number;
  total_videos: number;
  total_journals: number;
  total_journal_words: number;
  total_events: number;
  total_milestones: number;
  total_albums: number;
  total_places_visited: number;
  total_places_saved: number;
  total_memories: number;
  favorite_memories: number;
  active_days: number;
}

export interface RecapMonthBucket {
  month_key: string;
  label: string;
  photos_count: number;
  videos_count: number;
  journals_count: number;
  events_count: number;
  total_count: number;
  sample_media_id: string | null;
  sample_thumbnail_url: string | null;
}

export interface RecapTagStat {
  tag: string;
  count: number;
}

export interface RecapPlaceSummary {
  id: string;
  name: string;
  address_label: string | null;
  travel_collection: string | null;
  visited_date: string | null;
  has_visited: boolean;
  is_favorite: boolean;
}

export interface RecapAlbumSummary {
  id: string;
  title: string;
  category: string;
  event_date: string | null;
  media_count: number;
  is_favorite: boolean;
  cover_url: string | null;
}

export interface RecapMilestoneSummary {
  id: string;
  title: string;
  event_type: string;
  event_date: string;
  location_label: string | null;
}

export interface RecapMomentSummary {
  id: string;
  moment_type: "photo" | "video" | "journal" | "event";
  moment_date: string;
  title: string;
  subtitle: string | null;
  location_label: string | null;
  is_favorite: boolean;
  thumbnail_url: string | null;
}

export interface RecapMediaPreview {
  id: string;
  media_type: "photo" | "video";
  caption: string | null;
  taken_date: string | null;
  location_label: string | null;
  is_favorite: boolean;
  thumbnail_url: string | null;
  preview_url: string | null;
}

export interface RecapHighlightInfo {
  most_active_month_key: string | null;
  most_active_month_label: string | null;
  most_active_month_count: number;
  most_active_day: string | null;
  most_active_day_count: number;
}

export interface RecapPayload {
  stats: RecapStats;
  highlights: RecapHighlightInfo;
  monthly_breakdown: RecapMonthBucket[];
  top_tags: RecapTagStat[];
  visited_places: RecapPlaceSummary[];
  favorite_albums: RecapAlbumSummary[];
  milestones: RecapMilestoneSummary[];
  memorable_moments: RecapMomentSummary[];
  collage_media: RecapMediaPreview[];
  top_moods: RecapTagStat[];
  has_data: boolean;
  timezone: string;
}

export interface RecapItem {
  id: string;
  period_type: RecapPeriodType;
  title: string;
  start_date: string;
  end_date: string;
  generated_at: string;
  is_shared: boolean;
  share_token: string | null;
  share_expires_at: string | null;
  share_url: string | null;
  payload: RecapPayload;
}

export interface SharedRecapItem {
  title: string;
  period_type: RecapPeriodType;
  start_date: string;
  end_date: string;
  generated_at: string;
  owner_display_name: string;
  share_expires_at: string | null;
  payload: RecapPayload;
}

export type BackupExportType =
  | "full_archive"
  | "album"
  | "journals"
  | "calendar"
  | "documents"
  | "metadata";

export type BackupJobStatus = "pending" | "processing" | "completed" | "failed";

export interface BackupJobItem {
  id: string;
  export_type: BackupExportType;
  status: BackupJobStatus;
  label: string;
  options: Record<string, unknown>;
  filename: string | null;
  mime_type: string | null;
  file_size_bytes: number;
  item_counts: Record<string, number>;
  sha256_checksum: string | null;
  error_message: string | null;
  download_url: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  expires_at: string | null;
}

export interface StorageCategoryBreakdown {
  photos_bytes: number;
  videos_bytes: number;
  thumbnails_bytes: number;
  documents_bytes: number;
  avatars_bytes: number;
  trash_bytes: number;
  exports_bytes: number;
  used_bytes: number;
  quota_bytes: number;
  used_percentage: number;
}

export interface BackupOverview {
  storage: StorageCategoryBreakdown;
  counts: Record<string, number>;
  storage_provider: string;
  s3_configured: boolean;
  last_completed_backup_at: string | null;
  active_exports_count: number;
  trash_retention_days: number;
}

export interface BackupInspectResult {
  valid: boolean;
  format_version: string | null;
  exported_at: string | null;
  export_type: string | null;
  file_count: number;
  total_uncompressed_bytes: number;
  sha256_checksum: string;
  manifest_counts: Record<string, number>;
  restorable_counts: Record<string, number>;
  warnings: string[];
}

export interface BackupRestoreResult {
  restored_journals: number;
  restored_events: number;
  restored_places: number;
  restored_people: number;
  skipped_duplicates: number;
  warnings: string[];
}

export type CollaboratorRole = "viewer" | "editor";
export type CollaboratorStatus = "pending" | "accepted" | "revoked";
export type NotificationCategory =
  | "birthday"
  | "anniversary"
  | "reminder"
  | "letter_unlock"
  | "backup"
  | "storage_warning"
  | "shared_invite"
  | "system";

export interface CollaboratorItem {
  id: string;
  album_id: string;
  invited_email: string;
  invited_display_name: string | null;
  role: CollaboratorRole;
  status: CollaboratorStatus;
  invited_at: string;
  responded_at: string | null;
}

export interface AlbumShareLinkItem {
  id: string;
  album_id: string;
  token: string;
  share_url: string;
  label: string | null;
  allow_download: boolean;
  expires_at: string;
  revoked_at: string | null;
  is_active: boolean;
  view_count: number;
  created_at: string;
}

export interface AlbumSharingSettings {
  album_id: string;
  album_title: string;
  collaborators: CollaboratorItem[];
  links: AlbumShareLinkItem[];
}

export interface SharedWithMeItem {
  collaborator_id: string;
  album_id: string;
  album_title: string;
  album_category: string;
  album_description: string | null;
  cover_url: string | null;
  media_count: number;
  owner_display_name: string;
  role: CollaboratorRole;
  status: CollaboratorStatus;
  invited_at: string;
}

export interface SharedAlbumMediaItem {
  id: string;
  media_type: "photo" | "video";
  original_filename: string;
  caption: string | null;
  description: string | null;
  tags: string[];
  taken_at: string | null;
  location_label: string | null;
  thumbnail_url: string | null;
  preview_url: string | null;
  download_url: string | null;
  contributor_display_name: string;
  can_remove: boolean;
}

export interface SharedAlbumDetail {
  album_id: string;
  title: string;
  description: string | null;
  category: string;
  event_date: string | null;
  location_label: string | null;
  tags: string[];
  owner_display_name: string;
  my_role: CollaboratorRole;
  media_count: number;
  media: SharedAlbumMediaItem[];
}

export interface PublicSharedAlbum {
  title: string;
  description: string | null;
  category: string;
  event_date: string | null;
  location_label: string | null;
  owner_display_name: string;
  allow_download: boolean;
  expires_at: string;
  media_count: number;
  media: SharedAlbumMediaItem[];
}

export interface NotificationItem {
  id: string;
  category: NotificationCategory;
  title: string;
  message: string;
  action_url: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  unread_count: number;
  total: number;
}
