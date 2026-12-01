import type { Browser, DownloadItemLike, Suggest } from '../shared/browser';
import { Serial, Store } from '../shared/storage';
import type { DownloadOutcome, Message } from '../shared/types';
import { computeSuggestedPath, isEchoTranscriptDownload } from './download_router';
import { jobForTab } from './jobs';

export class Downloads {
  private lock = new Serial();
  constructor(private store: Store, private now: () => number, private changed: () => void) {}
  register(id: number, msg: Extract<Message,{type:'REGISTER_PENDING_DOWNLOAD'}>) {
    return this.lock.run(async () => {
      const [rt, local] = await Promise.all([this.store.runtime(), this.store.local()]);
      const job = jobForTab(rt,id), now = this.now();
      if (job?.kind !== 'export' || job.courseId !== msg.courseId || job.lectureKey !== msg.lectureKey ||
          !rt.managedTabIds.includes(id) || local.settings.dryRun) return {ok:false,error:'invalid_job'};
      if (rt.pendingDownload && rt.pendingDownload.expiresAt > now) return {ok:false,error:'busy'};
      const pending = {token:crypto.randomUUID(), courseId:job.courseId, courseCode:local.courses[job.courseId].courseCode,
        lectureKey:job.lectureKey, dateISO:job.dateISO, title:job.title, ext:msg.ext, tabId:id,
        registeredAt:now, expiresAt:now+30000};
      await this.store.editRuntime(r => { r.pendingDownload = pending; });
      return {ok:true,token:pending.token};
    });
  }
  determine(item: DownloadItemLike, suggest: Suggest): true {
    const cached = this.store.cachedRuntime;
    if (cached && !isEchoTranscriptDownload(item,cached.pendingDownload,this.now(),cached.managedTabIds)) {
      suggest();
      return true;
    }
    let replied = false;
    const reply: Suggest = value => {
      if (replied) return;
      replied = true;
      clearTimeout(timer);
      if (value) suggest(value); else suggest();
    };
    const timer = setTimeout(() => reply(), 1800);
    void this.lock.run(async () => {
      const rt = this.store.cachedRuntime ?? await this.store.runtime();
      const pending = rt.pendingDownload;
      if (!pending || item.id === undefined) { reply(); return; }
      const local = await this.store.local();
      const names = new Set<string>();
      for (const course of Object.values(local.courses)) {
        if (course.courseCode !== pending.courseCode) continue;
        const records = {...course.stagedLectures, ...course.syncedLectures};
        for (const [key, record] of Object.entries(records)) {
          if (course.courseId !== pending.courseId || key !== pending.lectureKey) names.add(record.filename.split('/').pop()!);
        }
      }
      for (const download of Object.values(rt.activeDownloads)) {
        if (download.courseCode === pending.courseCode) names.add(download.filename.split('/').pop()!);
      }
      const filename = computeSuggestedPath(item, pending, local.settings, names, this.now(), rt.managedTabIds);
      if (!filename || replied) { reply(); return; }
      let claimed = false;
      await this.store.editRuntime(r => {
        if (r.pendingDownload?.token !== pending.token || replied || this.now() >= pending.expiresAt) return;
        r.activeDownloads[String(item.id)] = {...pending, filename};
        delete r.pendingDownload;
        claimed = true;
      });
      if (replied && claimed) {
        await this.store.editRuntime(r => { delete r.activeDownloads[String(item.id)]; });
      } else if (claimed) reply({filename, conflictAction:'uniquify'});
      else reply();
    }).catch(() => reply());
    return true;
  }
  onChanged(delta: {id: number; state?: {current?: string}}) {
    const status = delta.state?.current;
    return this.lock.run(async () => {
      if (status !== 'complete' && status !== 'interrupted') return;
      const ctx = (await this.store.runtime()).activeDownloads[String(delta.id)];
      if (!ctx) return;
      const now = this.now(), filename = ctx.filename.split('/').pop()!;
      if (status === 'complete') await this.store.markLectureSynced(ctx.courseId, ctx.lectureKey,
        {title:ctx.title, dateISO:ctx.dateISO, filename, syncedAt:now},
        ctx.filename.startsWith('inbox/') ? 'direct' : 'staging');
      else await this.store.setCourseError(ctx.courseId,'download_interrupted',now);
      await this.store.editRuntime(r => {
        delete r.activeDownloads[String(delta.id)];
        for (const [token, result] of Object.entries(r.results)) if (now-result.at > 120000) delete r.results[token];
        r.results[ctx.token] = {status, filename, at:now};
      });
      this.changed();
    });
  }
  async wait(token: string, timeout = 30000): Promise<DownloadOutcome> {
    const deadline = Date.now() + Math.max(0, Math.min(30000, timeout));
    do {
      const result = (await this.store.runtime()).results[token];
      if (result) return {status:result.status, filename:result.filename};
      if (Date.now() >= deadline) break;
      await new Promise(resolve => setTimeout(resolve, Math.min(200,deadline-Date.now())));
    } while (true);
    return {status:'timeout'};
  }
  bind(api: Browser) {
    api.downloads.onDeterminingFilename.addListener((item,suggest) => this.determine(item,suggest));
    api.downloads.onChanged.addListener(delta => { void this.onChanged(delta); });
  }
}
