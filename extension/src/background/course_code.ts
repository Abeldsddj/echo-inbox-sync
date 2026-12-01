import { sanitizeFilenameSegment } from '../shared/filename';
export function extractCourseCodeFromText(text: string): string | null {
  const m = /(?:^|[^a-z\d])([a-z]{2,6}[\s-]*\d{3,5}[a-z]?)(?![a-z\d])/i.exec(text);
  return m ? m[1].replace(/[\s-]/g, '').toUpperCase() : null;
}
export function resolveCourseCode(src: {canvasCourseCode?: string; courseName?: string; echoTitle?: string; filename?: string}): string {
  const parts = [src.canvasCourseCode, src.courseName, src.echoTitle, src.filename].filter((s): s is string => !!s?.trim());
  return parts.map(extractCourseCodeFromText).find(Boolean) || (parts.length ? sanitizeFilenameSegment(parts[0], 32) : 'UNKNOWN');
}
