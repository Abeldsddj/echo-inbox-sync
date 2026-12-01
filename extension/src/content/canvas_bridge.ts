import type { Browser } from '../shared/browser';
import type { DiscoveredCourse, InboxSyncSettings, PopupState } from '../shared/types';
import { resolveCourseCode } from '../background/course_code';

export interface CanvasCourse { id: number|string; course_code?: string; name: string }
export interface CanvasTab { id: string; label: string; full_url?: string; html_url?: string; hidden?: boolean }
const recordings = /recording|echo|lecture/i;
export function shouldAutoDiscover(settings: InboxSyncSettings, last: number|undefined, now: number) {
  return settings.autoSyncEnabled && (last === undefined || now-last >= settings.cooldownMinutes*60000);
}
export function parseLinkHeader(header: string|null): string|null {
  return header?.match(/<([^>]+)>\s*;\s*rel\s*=\s*"?next\b/i)?.[1] ?? null;
}
export function pickRecordingTab(tabs: CanvasTab[]) {
  return tabs.find(t => !t.hidden && String(t.id).includes('external_tool') && recordings.test(t.label)) ?? null;
}
function localPath(value: string|undefined, origin: string): string|null {
  if (!value) return null;
  try {
    const url = new URL(value,origin);
    return url.origin === origin && !url.username && !url.password && !url.pathname.startsWith('//') ?
      url.pathname + url.search : null;
  } catch { return null; }
}
async function page<T>(fetcher: typeof fetch, path: string) {
  try {
    const response = await fetcher(path,{credentials:'same-origin',mode:'same-origin',redirect:'error'});
    if (!response.ok) return null;
    const rows: unknown = await response.json();
    return Array.isArray(rows) ? {rows:rows as T[], next:parseLinkHeader(response.headers.get('Link'))} : null;
  } catch { return null; }
}
export async function fetchActiveCourses(fetcher: typeof fetch, origin = location.origin) {
  let path: string|null = '/api/v1/courses?enrollment_state=active&per_page=50';
  const courses: CanvasCourse[] = [], seen = new Set<string>();
  while (path && !seen.has(path)) {
    seen.add(path);
    const part = await page<CanvasCourse>(fetcher,path);
    if (!part) return [];
    courses.push(...part.rows);
    path = localPath(part.next ?? undefined, origin);
    if (path && path.split('?')[0] !== '/api/v1/courses') break;
  }
  return courses;
}
export async function findEchoToolUrl(course: CanvasCourse, fetcher: typeof fetch, doc: Document, origin: string) {
  const coursePath = '/courses/' + encodeURIComponent(course.id) + '/external_tools/';
  const tabs = await page<CanvasTab>(fetcher,'/api/v1/courses/'+encodeURIComponent(course.id)+'/tabs');
  const tab = pickRecordingTab(tabs?.rows ?? []);
  const links = [...doc.querySelectorAll<HTMLAnchorElement>('nav a[href], [role="navigation"] a[href]')];
  const paths = [tab?.full_url, tab?.html_url, ...links.filter(a => recordings.test(a.textContent || '')).map(a => a.href)];
  for (const link of paths) {
    const path = localPath(link,origin);
    if (path?.startsWith(coursePath)) return origin + path.split('?')[0];
  }
  return '';
}
export async function discoverAndReportCourses(api: Browser, fetcher: typeof fetch, doc: Document, force: boolean) {
  const popup: PopupState = await api.runtime.sendMessage({type:'GET_POPUP_STATE'});
  if (!popup.ok || popup.syncing || (!force && !shouldAutoDiscover(popup.storage.settings,popup.storage.lastGlobalScanAt,Date.now()))) return;
  const rows: DiscoveredCourse[] = [];
  const origin = new URL(doc.URL).origin;
  for (const course of await fetchActiveCourses(fetcher,origin)) {
    const courseId = String(course.id), prior = popup.storage.courses[courseId];
    const courseCode = resolveCourseCode({canvasCourseCode:course.course_code,courseName:course.name});
    const ltiUrl = prior?.enabled === false ? prior.ltiUrl : await findEchoToolUrl(course,fetcher,doc,origin);
    rows.push({courseId, courseName:course.name, courseCode, ltiUrl});
  }
  if (rows.length) await api.runtime.sendMessage({type:'COURSES_DISCOVERED',courses:rows,force});
}
if (typeof chrome !== 'undefined' && typeof document !== 'undefined') {
  const discover = (force: boolean) => discoverAndReportCourses(chrome,fetch,document,force);
  chrome.runtime.onMessage.addListener((msg,_sender,reply) => {
    if (msg.type !== 'TRIGGER_CANVAS_DISCOVERY') return;
    void discover(true).then(() => reply({ok:true}),() => reply({ok:false}));
    return true;
  });
  void discover(false).catch(() => {});
}
