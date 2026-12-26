'use strict';

const fs = require('node:fs');
const path = require('node:path');

const desktopRoot = path.resolve(__dirname, '..');
const sourceDir = path.resolve(desktopRoot, '..', 'web', 'dist');
const targetDir = path.resolve(desktopRoot, 'renderer-dist');

if (!fs.existsSync(path.join(sourceDir, 'index.html'))) {
  console.error(
    `[desktop] Missing built web app at ${sourceDir}. Run "npm run build:web" before "npm run build:desktop".`,
  );
  process.exit(1);
}

fs.rmSync(targetDir, { recursive: true, force: true });
fs.cpSync(sourceDir, targetDir, { recursive: true });
console.log(`[desktop] Copied renderer bundle from ${sourceDir} to ${targetDir}`);
