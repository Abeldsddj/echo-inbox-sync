import type { DownloadItemLike } from '../shared/browser';
import type { InboxSyncSettings, PendingDownloadContext } from '../shared/types';
import { buildNormalizedFilename, sanitizeFilenameSegment } from '../shared/filename';
import { isEchoUrl } from '../shared/hosts';
export function isEchoTranscriptDownload(item: DownloadItemLike, pending: PendingDownloadContext | undefined,
    now: number, managedTabIds: number[]): boolean {
  if (!pending || now < pending.registeredAt || now >= pending.expiresAt) return false;
  if (/\.[a-z0-9]+$/i.test(item.filename) && !/\.(txt|vtt)$/i.test(item.filename)) return false;
  const blob = item.url?.startsWith('blob:') && pending.tabId !== undefined &&
    managedTabIds.includes(pending.tabId) && (isEchoUrl(item.url.slice(5)) || item.url.startsWith('blob:null/'));
  return !!blob || [item.url,item.finalUrl,item.referrer].some(isEchoUrl) || /-transcript\.(txt|vtt)$/i.test(item.filename);
}
export function computeSuggestedPath(item: DownloadItemLike, pending: PendingDownloadContext | undefined,
    settings: InboxSyncSettings, existingNames: Set<string>, now: number, managedTabIds: number[] = []): string | null {
  if (!pending || !isEchoTranscriptDownload(item, pending, now, managedTabIds)) return null;
  const ext = item.filename.match(/\.(txt|vtt)$/i)?.[1].toLowerCase() === 'vtt' ? 'vtt'
    : /\.txt$/i.test(item.filename) ? 'txt' : pending.ext;
  return [settings.mode === 'direct' ? 'inbox' : '_echo_inbox_staging', sanitizeFilenameSegment(pending.courseCode),
    buildNormalizedFilename(pending, ext, existingNames)].join('/');
}
