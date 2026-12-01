import { build } from 'vite';
import { copyFile } from 'node:fs/promises';

await build({ base: './', build: { rollupOptions: { input: 'src/ui/popup.html' } } });
for (const entry of ['background/service_worker', 'content/canvas_bridge', 'content/echo_worker']) {
  const name = entry.split('/')[1];
  await build({ build: { emptyOutDir: false, lib: {
    entry: 'src/' + entry + '.ts', name, formats: ['iife'], fileName: () => name + '.js'
  } } });
}
await copyFile('manifest.json', 'dist/manifest.json');
