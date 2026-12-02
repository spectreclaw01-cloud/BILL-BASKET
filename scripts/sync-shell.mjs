import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const sourcePath = path.join(root, 'public', 'index.html');
const targetPath = path.join(root, 'app', 'shell.ts');
const publicStylesPath = path.join(root, 'public', 'styles.css');
const appStylesPath = path.join(root, 'app', 'globals.css');
const source = fs.readFileSync(sourcePath, 'utf8');
const match = source.match(/<body[^>]*>([\s\S]*?)<\/body>/i);

if (!match) throw new Error('Could not find the public index body.');

const shell = match[1]
  .replace(/\s*<script\b[^>]*>[\s\S]*?<\/script>\s*/gi, '\n')
  .trimEnd();

fs.writeFileSync(targetPath, `export const billBasketShell = ${JSON.stringify(`\n${shell}\n`)};\n`);
fs.copyFileSync(publicStylesPath, appStylesPath);
console.log('Synchronized the app shell and styles from public/.');
