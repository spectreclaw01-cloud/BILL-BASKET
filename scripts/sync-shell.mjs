import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const sourcePath = path.join(root, 'public', 'index.html');
const targetPath = path.join(root, 'app', 'shell.ts');
const publicStylesPath = path.join(root, 'public', 'styles.css');
const appStylesPath = path.join(root, 'app', 'globals.css');
const source = fs.readFileSync(sourcePath, 'utf8');
const bodyStart = source.indexOf('<body');
const bodyContentStart = bodyStart < 0 ? -1 : source.indexOf('>', bodyStart) + 1;
const shellEndMarker = '<!-- BILL_BASKET_SHELL_END -->';
const shellEnd = source.indexOf(shellEndMarker, bodyContentStart);
const bodyEnd = source.indexOf('</body>', shellEnd);

if (bodyStart < 0 || bodyContentStart <= bodyStart || shellEnd < bodyContentStart || bodyEnd < shellEnd) {
  throw new Error('Could not find the public index body or shell boundary.');
}

const shell = source.slice(bodyContentStart, shellEnd).trimEnd();
if (shell.toLowerCase().includes('<script')) {
  throw new Error('Scripts must stay after the Bill Basket shell boundary.');
}

fs.writeFileSync(targetPath, `export const billBasketShell = ${JSON.stringify(`\n${shell}\n`)};\n`);
fs.copyFileSync(publicStylesPath, appStylesPath);
console.log('Synchronized the app shell and styles from public/.');
