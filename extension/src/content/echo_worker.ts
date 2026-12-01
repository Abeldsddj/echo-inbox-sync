import type { Browser } from '../shared/browser';
import type { InboxSyncSettings, Job, LastErrorCode, Message } from '../shared/types';
import { safeClick } from '../shared/safety_guard';
import { extractCourseCodeFromText } from '../background/course_code';
import * as dom from './echo_dom';

type Send = Browser['runtime']['sendMessage'];
async function until<T>(read: () => T, ms: number): Promise<T> {
  const end = Date.now() + ms;
  let value = read();
  while (!value && Date.now() < end) {
    await new Promise(resolve => setTimeout(resolve,Math.min(150,end-Date.now())));
    value = read();
  }
  return value;
}
export async function exportTranscript(doc: Document, job: Extract<Job,{kind:'export'}>, settings: InboxSyncSettings,
    send: Send, waitMs = 15000) {
  const result = (status: Extract<Message,{type:'EXPORT_RESULT'}>['status'], error?: LastErrorCode) =>
    send({type:'EXPORT_RESULT',courseId:job.courseId,lectureKey:job.lectureKey,status,error});
  if (!dom.isTranscriptsPanelVisible(doc)) {
    const toggle = await until(() => dom.findTranscriptsToggleButton(doc) || dom.isTranscriptsPanelVisible(doc),waitMs);
    if (!toggle) return result('no_transcript_yet');
    if (toggle !== true && !safeClick(toggle,dom.toggleLabel)) return result('error','unknown');
  }
  const download = await until(() => dom.findDownloadTranscriptsButton(doc),Math.min(waitMs,4500));
  if (!download) return result('no_transcript_yet');
  if (settings.dryRun) return result('dry_run');
  const reg = await send({type:'REGISTER_PENDING_DOWNLOAD', courseId:job.courseId, lectureKey:job.lectureKey,
    title:job.title,dateISO:job.dateISO,ext:settings.preferredFormat});
  if (!reg.ok || !safeClick(download,dom.downloadLabel)) return result('error','unknown');
  const option = await until(() => dom.findFormatOptionButton(doc,settings.preferredFormat),Math.min(waitMs,2000));
  if (option && !safeClick(option,dom.formatLabel(settings.preferredFormat))) return result('error','unknown');
  const outcome = await send({type:'WAIT_DOWNLOAD_RESULT',token:reg.token});
  if (outcome.status === 'complete') return result('downloaded');
  return result('error',outcome.status === 'interrupted' ? 'download_interrupted' : 'timeout');
}
export async function runEchoWorker(doc: Document, send: Send, waitMs = 15000) {
  const who = await send({type:'WHO_AM_I',pageUrl:doc.URL.split(/[?#]/)[0]});
  if (!who.ok || (!who.managed && !who.settings.autoSyncEnabled)) return;
  const job: Job|null = who.job;
  const kind = await until(() => {
    const k = dom.detectEchoPageKind(doc);
    return k === 'unknown' ? null : k;
  },waitMs);
  if (kind === 'login' && job) {
    return send({type:'EXPORT_RESULT',courseId:job.courseId,lectureKey:job.kind === 'export' ? job.lectureKey : '',status:'error',error:'login_required'});
  }
  if (kind === 'course_list' && (!job || job.kind === 'scan_list')) {
    const courseTitle = dom.extractCourseTitleFromEcho(doc);
    const read = () => dom.scanLectureRows(doc,{referenceDate:new Date(),courseTitle});
    const lectures = (await until(() => { const rows = read(); return rows.length ? rows : null; },Math.min(waitMs,4500))) ?? [];
    return send({type:'LECTURES_FOUND',courseId:job?.courseId,courseCodeHint:extractCourseCodeFromText(courseTitle) ?? undefined,lectures});
  }
  if (kind === 'player' && who.managed && job?.kind === 'export' &&
      (!job.url || new URL(job.url).pathname === new URL(doc.URL).pathname)) {
    return exportTranscript(doc,job,who.settings,send,waitMs);
  }
}
if (typeof chrome !== 'undefined' && typeof document !== 'undefined') {
  void runEchoWorker(document,msg => chrome.runtime.sendMessage(msg)).catch(() => {});
}
