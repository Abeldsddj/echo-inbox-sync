import {test,expect} from 'vitest';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
function scan(dir:string):string[] {
  return readdirSync(dir,{withFileTypes:true}).flatMap(e => {
    const path = join(dir,e.name);
    return e.isDirectory() ? scan(path) : path.endsWith('.ts') && /\.click\s*\(/.test(readFileSync(path,'utf8')) ? [path] : [];
  });
}
test('only safety_guard clicks',() => expect(scan('src')).toEqual(['src/shared/safety_guard.ts']));
