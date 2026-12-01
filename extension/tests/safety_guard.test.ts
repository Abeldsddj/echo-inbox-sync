import {JSDOM} from 'jsdom';
import {test,expect,vi} from 'vitest';
import {safeClick} from '../src/shared/safety_guard';
test.each(['Clear Transcripts','Delete','Remove','Logout','Sign out','Submit','清空','删除',
  '<span title="Clear Transcripts">Transcripts</span>','<span>Clear Transcripts</span>',
  ...['aria-label','title','data-testid','id'].map(a => '<i '+a+'="clearTranscripts"></i>')])('blocks %s',raw => {
  const el = new JSDOM('<button>Download Transcripts '+raw+'</button>').window.document.querySelector('button')!;
  const fn = vi.fn(); el.addEventListener('click',fn);
  expect(safeClick(el,/Transcripts/)).toBe(false); expect(fn).not.toHaveBeenCalled();
});
test.each(['disabled','aria-disabled="true"','data-testid="clear-transcripts"','id="clear_transcripts"'])('attribute %s',attr => {
  const el = new JSDOM('<button '+attr+'>Download Transcripts</button>').window.document.querySelector('button')!;
  expect(safeClick(el,/Download/)).toBe(false);
});
test.each(['Transcripts','Download Transcripts','.txt'])('allows %s',label => {
  const el = new JSDOM('<button>'+label+'</button>').window.document.querySelector('button')!;
  const spy = vi.fn(); el.addEventListener('click',spy);
  expect(safeClick(el,/Transcripts|txt/)).toBe(true); expect(spy).toHaveBeenCalledTimes(1);
});
test('accessible danger label and native form submission are blocked',() => {
  const doc = new JSDOM('<span id="action">Clear Transcripts</span><button aria-labelledby="action">Transcripts</button><form><button>Download Transcripts</button></form>').window.document;
  for (const button of doc.querySelectorAll('button')) expect(safeClick(button,/Transcripts/)).toBe(false);
});
