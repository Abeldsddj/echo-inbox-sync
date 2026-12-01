import {test,expect,vi} from 'vitest';
import {pickRecordingTab,parseLinkHeader,fetchActiveCourses,findEchoToolUrl,shouldAutoDiscover} from '../src/content/canvas_bridge';
import {defaults} from '../src/shared/storage';
import {fixture} from './dom_fixture';
const origin = 'https://canvas.anu.edu.au';
test('match visible external tool and extract next link',() => {
  const tab = {id:'external_tool_12',label:'Class Recordings'};
  expect(pickRecordingTab([{id:'modules',label:'Lectures'},{...tab,hidden:true},tab])).toBe(tab);
  expect(parseLinkHeader('<a>; rel="prev", <b>; rel="next"')).toBe('b');
  expect(shouldAutoDiscover(defaults,0,1)).toBe(false);
});
test('paginate same-origin relative URLs and reject external next',async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('[{"id":1}]',{headers:{Link:'<'+origin+'/api/v1/courses?page=2>; rel="next"'}}))
    .mockResolvedValueOnce(new Response('[{"id":2}]',{headers:{Link:'<https://example.com/api/v1/courses>; rel="next"'}}));
  expect(await fetchActiveCourses(fetcher,origin)).toEqual([{id:1},{id:2}]);
  expect(fetcher.mock.calls.map(c => c[0])).toEqual(['/api/v1/courses?enrollment_state=active&per_page=50','/api/v1/courses?page=2']);
  expect(fetcher.mock.calls[0][1].credentials).toBe('same-origin');
});
test.each([new Response('login',{status:401}),new Response('<html>Sign in</html>')])('unavailable API is quiet',async response => {
  expect(await fetchActiveCourses(vi.fn(async () => response),origin)).toEqual([]);
});
test('course-scoped sidebar fallback',async () => {
  const doc = fixture('canvas',origin+'/courses/1');
  expect(await findEchoToolUrl({id:1,name:'demo'},vi.fn(async () => new Response('[]')),doc,origin)).toBe(origin+'/courses/1/external_tools/7');
});
