import { JSDOM } from 'jsdom';
import {readFileSync} from 'node:fs';
export function fixture(name:string, url='https://echo360.org/lesson/one'): Document {
  return new JSDOM(readFileSync('tests/fixtures/'+name+'.html','utf8'),{url}).window.document;
}
