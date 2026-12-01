import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..');
const tessdataCommit = '87416418657359cb625c412a48b6e1d6d41c29bd';

const assets = [
  {
    path: 'public/assets/vendor/tesseract/worker.min.js',
    url: 'https://cdn.jsdelivr.net/npm/tesseract.js@v5.1.1/dist/worker.min.js',
    sha256: 'aca1229639fc9907d86f96e825955a2b7c5716d17f3bc3acd71f9c7ab66181fc'
  },
  {
    path: 'public/assets/vendor/tesseract-core/tesseract-core-lstm.wasm.js',
    url: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@v5.1.1/tesseract-core-lstm.wasm.js',
    sha256: '8f04aa0cc81e7bde33f80e92fa01a7a665f0b4884d098acf5de9c7104a11dfaa'
  },
  {
    path: 'public/assets/vendor/tesseract-core/tesseract-core-simd-lstm.wasm.js',
    url: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@v5.1.1/tesseract-core-simd-lstm.wasm.js',
    sha256: 'ce20eda9533cbed1e6c2b4276fbae1e0adc61b6754b5513084be601787b457cf'
  }
];

const languages = {
  deu: '19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d',
  eng: '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2',
  fra: 'ced037562e8c80c13122dece28dd477d399af80911a28791a66a63ac1e3445ca',
  nld: 'ced0e5e046a84c908a6aa7accbef9a232c4a5d9a8276691b81c6ee64d02963f6',
  spa: '6f2e04d02774a18f01bed44b1111f2cd7f3ba7ac9dc4373cd3f898a40ea6b464'
};

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function fetchBytes(url) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`Could not download ${url}: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function fileMatches(path, expectedHash, compressed = false) {
  try {
    const bytes = await readFile(path);
    return sha256(compressed ? gunzipSync(bytes) : bytes) === expectedHash;
  } catch {
    return false;
  }
}

async function ensureAsset(asset) {
  const destination = resolve(root, asset.path);
  if (await fileMatches(destination, asset.sha256)) return false;
  const bytes = await fetchBytes(asset.url);
  if (sha256(bytes) !== asset.sha256) throw new Error(`Checksum mismatch for ${asset.path}`);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, bytes);
  return true;
}

async function ensureLanguage(language, expectedHash) {
  const destination = resolve(root, `public/assets/vendor/tessdata/${language}.traineddata.gz`);
  if (await fileMatches(destination, expectedHash, true)) return false;
  const url = `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${tessdataCommit}/${language}.traineddata`;
  const bytes = await fetchBytes(url);
  if (sha256(bytes) !== expectedHash) throw new Error(`Checksum mismatch for ${language} OCR data`);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, gzipSync(bytes, { level: 9 }));
  return true;
}

const changed = [];
for (const asset of assets) {
  if (await ensureAsset(asset)) changed.push(asset.path);
}
for (const [language, hash] of Object.entries(languages)) {
  if (await ensureLanguage(language, hash)) changed.push(`${language}.traineddata.gz`);
}

console.log(changed.length
  ? `Prepared ${changed.length} checksum-verified OCR assets.`
  : 'OCR assets already verified.');
