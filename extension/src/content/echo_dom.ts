// 首次真实联调时，所有 EchoVideo 页面、列表、字幕面板及控件的匹配规则只改此文件。
import { inferYearFromText, parseLectureDate } from '../shared/date_parser';
import { evaluateClickSafety, extractElementSignature } from '../shared/safety_guard';
import { isEchoUrl } from '../shared/hosts';
import type { DiscoveredLecture, TranscriptFormat } from '../shared/types';

const controls = 'button,[role="button"],[role="menuitem"],[role="option"],a[href],input[type="button"]';
export const toggleLabel = /\btranscripts?\b|字幕|文字稿/i;
export const downloadLabel = /\bdownload\s+(?:the\s+)?transcripts?\b|下载(?:字幕|文字稿)/i;
export const formatLabel = (f: TranscriptFormat) => f === 'txt' ? /\btxt\b|plain text|纯文字/i : /\bvtt\b|webvtt/i;
const listRows = 'tr,[role="row"],li,article,[data-lecture-id],[data-media-id]';
const mediaLink = /\/(?:lesson|media|lecture|class|player|playback)\/[^/?#]+/i;
function visible(el: HTMLElement) {
  if (el.closest('[hidden],[aria-hidden="true"],[inert]')) return false;
  for (let n: HTMLElement|null = el; n; n = n.parentElement) {
    const css = n.ownerDocument.defaultView?.getComputedStyle(n);
    if (css?.display === 'none' || css?.visibility === 'hidden') return false;
  }
  return true;
}
function control(doc: Document, allow: RegExp, exclude?: RegExp, exact?: RegExp) {
  return [...doc.querySelectorAll<HTMLElement>(controls)].find(el => {
    const sig = extractElementSignature(el);
    const labels = [el.getAttribute('aria-label'), el.getAttribute('title'), el.textContent];
    return visible(el) && !exclude?.test(sig) && (!exact || labels.some(label => exact.test(label?.trim() || ''))) &&
      evaluateClickSafety(el,allow).allowed;
  }) ?? null;
}
export const findTranscriptsToggleButton = (doc: Document) => control(doc,toggleLabel,downloadLabel,
  /^(?:(?:show|open|toggle|view|hide)\s+)?transcripts?(?:\s+panel)?$|^(?:显示|打开)?(?:字幕|文字稿)$/i);
export const findDownloadTranscriptsButton = (doc: Document) => control(doc,downloadLabel);
export const findFormatOptionButton = (doc: Document,f: TranscriptFormat) => control(doc,formatLabel(f));
export function isTranscriptsPanelVisible(doc: Document) {
  return !!findDownloadTranscriptsButton(doc) || [...doc.querySelectorAll<HTMLElement>('[role="region"],aside,section,[role="tabpanel"]')]
    .some(el => visible(el) && toggleLabel.test(el.getAttribute('aria-label') || ''));
}
export function extractCourseTitleFromEcho(doc: Document) {
  return doc.querySelector('h1,[role="heading"][aria-level="1"]')?.textContent?.trim() || doc.title;
}
function lectureLink(row: Element) {
  return [...row.querySelectorAll<HTMLAnchorElement>('a[href]')].find(link =>
    isEchoUrl(link.href) && mediaLink.test(new URL(link.href).pathname));
}
export function detectEchoPageKind(doc: Document): 'course_list'|'player'|'login'|'unknown' {
  if (doc.querySelector('input[type="password"]') || /^(?:sign in|log in|登录)\b/i.test(doc.title) ||
      /\/(?:login|signin|sign_in)(?:\/|$)/i.test(new URL(doc.URL).pathname)) return 'login';
  if (doc.querySelector('video') || findTranscriptsToggleButton(doc) || isTranscriptsPanelVisible(doc)) return 'player';
  if ([...doc.querySelectorAll(listRows)].some(lectureLink) ||
      /classes|class list|recordings|课程录像/i.test(extractCourseTitleFromEcho(doc))) return 'course_list';
  return 'unknown';
}
const dateText = /\d{4}-\d\d-\d\d|\d{4}年\d{1,2}月\d{1,2}日|(?:周[一二三四五六日天]\s*)?\d{1,2}\s*[,，]\s*\d{1,2}月|\d{1,2}月\d{1,2}日|\d{1,2}\/\d{1,2}\/\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4}/;
export function scanLectureRows(doc: Document, ctx: {referenceDate:Date; courseTitle?:string}): DiscoveredLecture[] {
  const rows: DiscoveredLecture[] = [], seen = new Set<string>();
  for (const row of doc.querySelectorAll<HTMLElement>(listRows)) {
    const link = lectureLink(row);
    if (!link || !visible(row) || row.getAttribute('aria-disabled') === 'true' || seen.has(link.href)) continue;
    const url = new URL(link.href);
    const time = row.querySelector('time');
    const dateRaw = time?.getAttribute('datetime')?.split('T')[0] ||
      (time?.textContent || row.textContent || '').match(dateText)?.[0] || '';
    const dateISO = parseLectureDate(dateRaw,{...ctx,fallbackYear:inferYearFromText(ctx.courseTitle || '') ?? undefined});
    const title = link.textContent?.trim() || link.getAttribute('aria-label') || row.querySelector('[role="heading"],h2,h3')?.textContent?.trim();
    if (!title) continue;
    const uuid = url.pathname.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i)?.[0];
    const lectureKey = uuid || row.dataset.lectureId || row.dataset.mediaId || [dateISO,title,rows.length].join('|');
    // Media navigation uses the public path. Do not persist query parameters.
    rows.push({lectureKey,title,dateRaw,dateISO,url:url.origin+url.pathname});
    seen.add(link.href);
  }
  return rows;
}
