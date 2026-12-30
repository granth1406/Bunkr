// Copies the web files Bunkr already has into www/, which is the folder
// Capacitor ships inside the app. Nothing is bundled or rewritten; the
// app in the phone is byte-for-byte the app in the browser.
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const files = [
  'index.html',
  'index.css',
  'index.js',
  'background3d.js',
  'chalkpad-import.js',
  'chalkpad-import.css',
  'chalkpad-inject.js'
];

await rm('www', { recursive: true, force: true });
await mkdir('www', { recursive: true });

for (const file of files) {
  if (!existsSync(file)) {
    throw new Error('build-www: missing ' + file);
  }
  await cp(file, 'www/' + file);
}

console.log('www/ built: ' + files.join(', '));
