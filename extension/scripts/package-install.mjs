import { copyFile, cp, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Assemble the tree that students receive when they extract the installer ZIP.
const root = fileURLToPath(new URL('../../', import.meta.url));
const output = resolve(process.argv[2]);
await mkdir(join(output, 'extension'), { recursive: true });
await cp(join(root, 'extension/dist'), join(output, 'extension/dist'), { recursive: true });
await copyFile(join(root, 'README.md'), join(output, 'README.md'));
await mkdir(join(output, 'local-mover'), { recursive: true });
for (const file of ['choose_inbox_and_install.sh', 'choose_inbox_and_install.ps1', 'inbox_mover.py']) {
  await copyFile(join(root, 'local-mover', file), join(output, 'local-mover', file));
}
