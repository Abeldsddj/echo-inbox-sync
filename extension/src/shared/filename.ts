import type { TranscriptFormat } from './types';

export function sanitizeFilenameSegment(raw: string, maxLength = 80): string {
  const clean = raw.normalize('NFC').replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, '')
    .replace(/\.{2,}/g, '').replace(/\s+/g, '_').replace(/^[._]+|[._]+$/g, '');
  const limit = Math.max(1, maxLength);
  const chars = Array.from(clean || 'Recording').slice(0, limit);
  let result = chars.join('').replace(/[._]+$/, '') || 'Recording'.slice(0, limit);
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(result)) {
    result = result.replace(/^([^.]+)/, '$1_').slice(0, limit);
  }
  return result;
}

export function buildNormalizedFilename(meta: {dateISO: string; courseCode: string; title: string},
    ext: TranscriptFormat, existing = new Set<string>()): string {
  const stem = [meta.dateISO, meta.courseCode, meta.title].map(s => sanitizeFilenameSegment(s)).join('_');
  let filename = stem + '.' + ext;
  const names = new Set([...existing].map(s => s.toLowerCase()));
  for (let n = 2; names.has(filename.toLowerCase()); n++) filename = stem + '_' + n + '.' + ext;
  return filename;
}
