/* global console */
// Renders public/*.svg to the PNG icons the manifest needs, using a locally installed Edge or
// Chrome in headless mode (no npm dependency). Run from apps/web: node scripts/make-icons.mjs
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const browsers = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];
const browser = browsers.find(existsSync);
if (!browser) throw new Error('No Edge/Chrome found to render the SVG icons.');

const jobs = [
  ['icon.svg', 'pwa-192.png', 192],
  ['icon.svg', 'pwa-512.png', 512],
  ['icon-maskable.svg', 'pwa-maskable-512.png', 512],
];
for (const [svg, png, size] of jobs) {
  execFileSync(browser, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    `--window-size=${size},${size}`,
    `--screenshot=${resolve(root, 'public', png)}`,
    pathToFileURL(resolve(root, 'public', svg)).href,
  ]);
  console.log(`public/${png} (${size}x${size})`);
}
