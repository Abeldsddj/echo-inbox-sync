import {test,expect,vi} from 'vitest';
import {runEchoWorker} from '../src/content/echo_worker';
import {fixture} from './dom_fixture';
import {defaults} from '../src/shared/storage';
import {lecture} from './fake';
async function execute(name:string,dryRun=false) {
  const doc = fixture(name);
  const events:string[] = [], statuses:string[] = [];
  const clear = vi.fn();
  doc.querySelector('#clear')?.addEventListener('click',clear);
  doc.querySelector('[aria-label="Transcripts"]')?.addEventListener('click',() => {
    events.push('open panel'); doc.querySelector('section')!.hidden = false;
  });
  doc.querySelector('#download')?.addEventListener('click',() => {
    events.push('click download'); doc.querySelector('[role="menu"]')?.removeAttribute('hidden');
  });
  for (const opt of doc.querySelectorAll('[role="menuitem"]')) opt.addEventListener('click',() => events.push(opt.textContent!));
  await runEchoWorker(doc,async msg => {
    events.push(msg.type);
    if (msg.type === 'WHO_AM_I') return {ok:true,managed:true,settings:{...defaults,dryRun,preferredFormat:'vtt'},
      job:{...lecture(),kind:'export',courseId:'1'}};
    if (msg.type === 'REGISTER_PENDING_DOWNLOAD') return {ok:true,token:'fake'};
    if (msg.type === 'WAIT_DOWNLOAD_RESULT') return {ok:true,status:'complete'};
    if (msg.type === 'EXPORT_RESULT') statuses.push(msg.error ?? msg.status);
    return {ok:true};
  },0);
  expect(clear).not.toHaveBeenCalled();
  return {events,statuses};
}
test('register before official download and wait before result',async () => {
  expect((await execute('player')).events).toEqual(['WHO_AM_I','open panel','REGISTER_PENDING_DOWNLOAD','click download','WAIT_DOWNLOAD_RESULT','EXPORT_RESULT']);
});
test('select requested format',async () => {
  const {events,statuses} = await execute('menu');
  expect(events).toContain('.vtt'); expect(events).not.toContain('.txt'); expect(statuses).toEqual(['downloaded']);
});
test('dry run and unavailable transcript',async () => {
  const dry = await execute('player',true);
  expect(dry.statuses).toEqual(['dry_run']); expect(dry.events).not.toContain('click download');
  expect((await execute('no-download')).statuses).toEqual(['no_transcript_yet']);
  expect((await execute('login')).statuses).toEqual(['login_required']);
});
test('user-owned page only reports list',async () => {
  const events:string[] = [];
  await runEchoWorker(fixture('list'),async msg => {
    events.push(msg.type); return {ok:true,managed:false,job:null,settings:defaults};
  },0);
  expect(events).toEqual(['WHO_AM_I','LECTURES_FOUND']);
});
