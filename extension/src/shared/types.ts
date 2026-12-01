export type TranscriptFormat = 'txt' | 'vtt';
export type SaveMode = 'staging' | 'direct';          // staging → _echo_inbox_staging；direct → inbox
export type LastErrorCode = 'login_required' | 'timeout' | 'echo_not_found' | 'download_interrupted' | 'unknown';

export interface InboxSyncSettings {
  autoSyncEnabled: boolean;     // 默认 true
  cooldownMinutes: number;      // 默认 360；popup 只给 60/180/360/720/1440
  preferredFormat: TranscriptFormat; // 默认 'txt'
  mode: SaveMode;               // 默认 'staging'
  dryRun: boolean;              // 默认 false
}

export interface SyncedLectureRecord { dateISO: string; title: string; filename: string; syncedAt: number; }

export interface CourseRecord {
  courseId: string;
  courseCode: string;
  courseName: string;
  ltiUrl: string;
  enabled: boolean;                               // 默认 true
  lastCheckedAt?: number;
  lastError?: { code: LastErrorCode; at: number }; // 成功检查一次后清除
  syncedLectures: Record<string, SyncedLectureRecord>;
  stagedLectures: Record<string, SyncedLectureRecord>; // Download completed, final archive not confirmed.
  pendingRetries: Record<string, number>;         // lectureKey → 上次「无字幕」时间
}

export interface InboxSyncStorage {               // chrome.storage.local, key 'echoInboxSyncState'
  schemaVersion: 2;
  lastGlobalScanAt?: number;
  settings: InboxSyncSettings;
  courses: Record<string, CourseRecord>;
}

export interface PendingDownloadContext {
  token: string; courseId: string; courseCode: string; lectureKey: string;
  dateISO: string; title: string; ext: TranscriptFormat;
  registeredAt: number; expiresAt: number;        // registeredAt + 30_000
  tabId?: number;
}

export type Job =
  | { kind: 'scan_list'; courseId: string }
  | { kind: 'export'; courseId: string; lectureKey: string; title: string; dateISO: string; url?: string };

export interface RuntimeSessionState {            // chrome.storage.session, key 'echoInboxRuntime'
  remaining: DiscoveredLecture[];
  results: Record<string, DownloadOutcome & {at: number}>;
  nextCourseAt?: number;
  courseError?: LastErrorCode;
  managedTabIds: number[];
  queue: string[];                                // 待检查 courseId
  total: number;                                  // 本轮总门数（用于「第 i/total 门」）
  activeTask?: { courseId: string; tabId: number; startedAt: number; lectureStartedAt?: number };
  jobs: Record<string, Job>;                      // key = String(tabId)
  pendingDownload?: PendingDownloadContext;
  activeDownloads: Record<string, PendingDownloadContext & { filename: string }>; // key = String(downloadId)
}

export interface DiscoveredCourse { courseId: string; courseCode: string; courseName: string; ltiUrl: string; }
export interface DiscoveredLecture { lectureKey: string; title: string; dateRaw: string; dateISO: string | null; url?: string; }

export interface PopupState {
  ok: true;
  storage: InboxSyncStorage;
  syncing: boolean;
  progress?: { index: number; total: number; courseCode: string };  // index 从 1 开始
  canvasTabOpen: boolean;          // 浏览器里是否有匹配 Canvas 域名的标签页
  nextAutoScanAt?: number;         // lastGlobalScanAt + cooldown；无记录则 undefined
}

export type ExportStatus = 'downloaded' | 'no_transcript_yet' | 'dry_run' | 'error';
export type Message =
  | { type: 'COURSES_DISCOVERED'; courses: DiscoveredCourse[]; force?: boolean }
  | { type: 'TRIGGER_CANVAS_DISCOVERY'; force: true }
  | { type: 'WHO_AM_I'; pageUrl: string }
  | { type: 'LECTURES_FOUND'; courseId?: string; courseCodeHint?: string; lectures: DiscoveredLecture[] }
  | { type: 'REGISTER_PENDING_DOWNLOAD'; courseId: string; lectureKey: string; dateISO: string; title: string; ext: TranscriptFormat }
  | { type: 'WAIT_DOWNLOAD_RESULT'; token: string; timeoutMs?: number }
  | { type: 'EXPORT_RESULT'; courseId: string; lectureKey: string; status: ExportStatus; error?: LastErrorCode }
  | { type: 'GET_POPUP_STATE' | 'STATE_CHANGED' }
  | { type: 'UPDATE_SETTINGS'; patch: Partial<InboxSyncSettings> }
  | { type: 'TOGGLE_COURSE'; courseId: string; enabled: boolean }
  | { type: 'TRIGGER_MANUAL_SYNC'; courseId?: string };

export type DownloadOutcome = {status: 'complete' | 'interrupted' | 'timeout'; filename?: string};
