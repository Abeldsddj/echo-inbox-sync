import type { Browser } from '../shared/browser';
import { isCanvasUrl, isEchoUrl } from '../shared/hosts';
import { Serial, Store } from '../shared/storage';
import type { CourseRecord, DiscoveredLecture, ExportStatus, LastErrorCode, RuntimeSessionState, SaveMode } from '../shared/types';
import { assignJob, jobForTab } from './jobs';

interface Dependencies {
  tabs: Pick<Browser['tabs'], 'create'|'update'|'remove'>;
  storage: Store;
  now: () => number;
  setTimer: (callback: () => void, delay: number) => unknown;
  clearTimer: (timer: unknown) => void;
  wakeAt?: (deadline: number) => void;
  changed?: () => void;
}
export function incremental(course: CourseRecord, rows: DiscoveredLecture[], now: number, mode: SaveMode) {
  const seen = new Set<string>();
  return rows.filter(row => {
    if (!row.dateISO || !isEchoUrl(row.url) || seen.has(row.lectureKey) ||
        Object.hasOwn(course.syncedLectures, row.lectureKey) ||
        (mode === 'staging' && Object.hasOwn(course.stagedLectures, row.lectureKey))) return false;
    seen.add(row.lectureKey);
    const retry = course.pendingRetries[row.lectureKey];
    return retry === undefined || now - retry >= 12 * 3600000;
  });
}
export function progress(rt: RuntimeSessionState, courses: Record<string, CourseRecord>) {
  if (!rt.activeTask) return undefined;
  return {index: rt.total - rt.queue.length, total: rt.total, courseCode:courses[rt.activeTask.courseId].courseCode};
}
export class ScanQueue {
  private lock = new Serial();
  private timer?: unknown;
  constructor(private deps: Dependencies) {}
  private get store() { return this.deps.storage; }
  async isManagedTab(id: number) { return (await this.store.runtime()).managedTabIds.includes(id); }
  private arm(deadline: number) {
    if (this.timer !== undefined) this.deps.clearTimer(this.timer);
    this.timer = this.deps.setTimer(() => { void this.tick(); }, Math.max(0, deadline - this.deps.now()));
    this.deps.wakeAt?.(deadline);
  }
  enqueue(ids: string[], force: boolean) {
    return this.lock.run(async () => {
      const [s, rt] = await Promise.all([this.store.local(), this.store.runtime()]);
      if (rt.activeTask || rt.queue.length || (!force && (!s.settings.autoSyncEnabled ||
          (s.lastGlobalScanAt !== undefined && this.deps.now()-s.lastGlobalScanAt < s.settings.cooldownMinutes*60000)))) return 0;
      const enabled = [...new Set(ids)].filter(id => s.courses[id]?.enabled);
      if (!enabled.length) return 0;
      await this.store.editRuntime(r => { r.queue = enabled; r.total = enabled.length; delete r.nextCourseAt; });
      await this.store.edit(local => { local.lastGlobalScanAt = this.deps.now(); });
      await this.advance();
      return enabled.length;
    });
  }
  private async finish(error?: LastErrorCode, alreadyClosed = false) {
    const rt = await this.store.runtime(), task = rt.activeTask;
    if (!task) return;
    if (this.timer !== undefined) {
      this.deps.clearTimer(this.timer);
      this.timer = undefined;
    }
    const now = this.deps.now();
    const lastError = error ?? rt.courseError;
    await this.store.edit(s => {
      const c = s.courses[task.courseId];
      if (lastError) c.lastError = {code:lastError, at:now};
      else if (!alreadyClosed) delete c.lastError;
      if (!alreadyClosed) c.lastCheckedAt = now;
    });
    if (!alreadyClosed && rt.managedTabIds.includes(task.tabId)) {
      await this.deps.tabs.remove(task.tabId).catch(() => {});
    }
    const next = await this.store.editRuntime(r => {
      r.managedTabIds = r.managedTabIds.filter(id => id !== task.tabId);
      assignJob(r, task.tabId);
      if (r.pendingDownload?.tabId === task.tabId) delete r.pendingDownload;
      delete r.activeTask; delete r.courseError;
      r.remaining = [];
      if (r.queue.length) r.nextCourseAt = now + 3000;
      else { r.total = 0; delete r.nextCourseAt; }
    });
    if (next.nextCourseAt) this.arm(next.nextCourseAt);
    this.deps.changed?.();
  }
  private async advance(discovered?: DiscoveredLecture[]) {
    let rt = await this.store.runtime();
    const now = this.deps.now();
    if (rt.activeTask) {
      const task = rt.activeTask;
      const deadline = Math.min(task.startedAt+180000, (task.lectureStartedAt ?? Infinity)+45000);
      if (now >= deadline) await this.finish('timeout');
      else this.arm(deadline);
      return;
    }
    if (rt.nextCourseAt && now < rt.nextCourseAt) { this.arm(rt.nextCourseAt); return; }
    while (rt.queue.length) {
      const id = rt.queue[0], course = (await this.store.local()).courses[id];
      if (!course?.enabled || (!discovered && !isCanvasUrl(course.ltiUrl))) {
        if (course?.enabled) await this.store.setCourseError(id, 'echo_not_found', now);
        rt = await this.store.editRuntime(r => { r.queue.shift(); });
        continue;
      }
      try {
        // Reserve ownership and job before navigating into a content script.
        const tab = await this.deps.tabs.create({url:'about:blank', active:false});
        if (tab.id === undefined) throw Error('missing tab id');
        const tabId = tab.id;
        await this.store.editRuntime(r => {
          r.queue.shift(); delete r.nextCourseAt;
          r.managedTabIds.push(tabId);
          r.remaining = discovered ?? [];
          r.activeTask = {tabId, courseId:id, startedAt:now};
          assignJob(r, tabId, {kind:'scan_list', courseId:id});
        });
        if (discovered) await this.nextLecture();
        else {
          await this.deps.tabs.update(tabId, {url:course.ltiUrl});
          this.arm(now + 180000);
        }
        this.deps.changed?.();
        return;
      } catch {
        if ((await this.store.runtime()).activeTask) { await this.finish('unknown'); return; }
        await this.store.setCourseError(id, 'unknown', now);
        rt = await this.store.editRuntime(r => { r.queue.shift(); });
      }
    }
    await this.store.editRuntime(r => { r.total = 0; delete r.nextCourseAt; });
    this.deps.changed?.();
  }
  tick() { return this.lock.run(() => this.advance()); }
  onTabRemoved(id: number) {
    return this.lock.run(async () => {
      if ((await this.store.runtime()).activeTask?.tabId === id) await this.finish(undefined, true);
    });
  }
  onNavigation(id: number, url: string) {
    return this.lock.run(async () => {
      if ((await this.store.runtime()).activeTask?.tabId !== id || url === 'about:blank') return;
      if ((!isEchoUrl(url) && !isCanvasUrl(url)) || /\/(?:login|sign_in|signin)(?:[/?#]|$)/i.test(new URL(url).pathname)) {
        await this.finish('login_required');
      }
    });
  }
  private async nextLecture() {
    const rt = await this.store.runtime(), task = rt.activeTask!;
    const row = rt.remaining[0];
    if (!row) { await this.finish(); return; }
    const now = this.deps.now();
    if (now >= task.startedAt + 180000) { await this.finish('timeout'); return; }
    await this.store.editRuntime(r => {
      r.remaining.shift(); r.activeTask!.lectureStartedAt = now;
      assignJob(r, task.tabId, {kind:'export', courseId:task.courseId, lectureKey:row.lectureKey,
        title:row.title, dateISO:row.dateISO!, url:row.url});
    });
    try { await this.deps.tabs.update(task.tabId, {url:row.url!}); }
    catch { await this.finish('unknown'); return; }
    this.arm(Math.min(task.startedAt+180000, now+45000));
  }
  onLecturesFound(id: number, courseId: string, lectures: DiscoveredLecture[], fromUserList = false) {
    return this.lock.run(async () => {
      const [rt, local] = await Promise.all([this.store.runtime(), this.store.local()]);
      const course = local.courses[courseId];
      if (!course?.enabled) return [];
      const rows = incremental(course, lectures, this.deps.now(), local.settings.mode);
      const job = jobForTab(rt,id);
      if (job?.kind === 'scan_list' && job.courseId === courseId) {
        await this.store.editRuntime(r => { r.remaining = rows; });
        await this.nextLecture();
      } else if (fromUserList && local.settings.autoSyncEnabled && rows.length && !rt.activeTask && !rt.queue.length) {
        // The foreground list is already scanned. Only navigate our own tab.
        await this.store.editRuntime(r => { r.queue = [courseId]; r.total = 1; delete r.nextCourseAt; });
        await this.advance(rows);
      }
      return rows;
    });
  }
  onExportResult(id: number, courseId: string, key: string, status: ExportStatus, error?: LastErrorCode) {
    return this.lock.run(async () => {
      const rt = await this.store.runtime(), job = jobForTab(rt,id);
      if (!job || job.courseId !== courseId) return;
      if (error === 'login_required' && status === 'error') { await this.finish(error); return; }
      if (job.kind !== 'export' || job.lectureKey !== key) return;
      const course = (await this.store.local()).courses[courseId];
      const code = /^[A-Z]{2,6}\d{3,5}[A-Z]?$/.test(course.courseCode) ? course.courseCode : '课程';
      console.info('[EchoInboxSync]', code, status, error ?? '');
      if (status === 'no_transcript_yet') await this.store.markLecturePendingRetry(courseId, key, this.deps.now());
      await this.store.editRuntime(r => {
        if (status === 'error') r.courseError = error ?? 'unknown';
        if (r.pendingDownload?.tabId === id) delete r.pendingDownload;
      });
      await this.nextLecture();
    });
  }
}
