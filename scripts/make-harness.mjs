// Builds harness.html: the real app, plus the fake in-app browser, so the
// Chalkpad screens can be looked at without a phone. Not part of the app.
import { readFile, writeFile } from 'node:fs/promises';

const html = await readFile('index.html', 'utf8');
const anchor = '<script src="chalkpad-import.js"></script>';

if (!html.includes(anchor)) {
  throw new Error('make-harness: could not find the chalkpad-import.js tag in index.html');
}

const injected = [
  '<script src="test/harness-stub.js"></script>',
  '  <script src="test/harness-scenario.js"></script>',
  '  ' + anchor
].join('\n  ');

await writeFile('harness.html', html.replace(anchor, injected));
console.log('harness.html written');
