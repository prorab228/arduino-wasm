#!/usr/bin/env node
// Первичная подготовка минимальных Clang-паков для Pico и Blue Pill.
//
// Референс arduino-compiler-wasm (MIT) уже собрал ядра нативным GCC; этот
// скрипт фиксирует конкретный коммит, проверяет SHA-256 каждого исходного
// .tar.br и перекодирует его в .tar.gz для нашего worker'а (decompression
// stream в Chrome не умеет 'br'). GitHub Actions workflow clang-packs
// запускает его вручную и публикует результат как artifact.
//
// Следующий этап — заменить bootstrap собственным нативным GCC-билдом паков.
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const REF = '485a2359495d5bfa601d838ac961fb34346ffab3';
const BASE = `https://raw.githubusercontent.com/danish9661/arduino-compiler-wasm/${REF}/`;
const OUT = join(ROOT, '.build', 'clang-packs');

export const ASSETS = [
  ['toolchain/clang.wasm', 'toolchain/clang-v3/clang.wasm', '7546c54c07c392e231ea450f8e3aaa6680346ffeb08e13d97d970b26d88666e5'],
  ['toolchain/include.tgz', 'toolchain/clang-v3/include.tgz', null],
  ['packs/rp2040-pico-core.tar.gz', 'dist/packs/cores/rp2040/6.0.0/rp2040-rp2040-rpipico/608479fd/pack.tar.br', '6477476435722efde7abbf4cb0831fa7da5dc9d09d983586fb60ba47b4914e2d'],
  ['packs/rp2040-family.tar.gz', 'dist/packs/family/rp2040/6.0.0/rp2040-family-full-08538b98/pack.tar.br', '0287f74608278cfc648c01ebb00823fa5457cc6d35cd1338502734d2b141ce8a'],
  ['packs/stm32-bluepill-f103c8.tar.gz', 'dist/packs/cores/stm32/2.12.0/STMicroelectronics-stm32-GenF1-pnum=BLUEPILL_F103C8/5509950b606e/pack.tar.br', '8ed7121555716d366c58aaf44d4ebe19044aa05d8814fb90438f0fc21e0a5422'],
  ['stm32-sysroot.tar.gz', 'web/stm32-sysroot.tar.br', null]
];

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function main() {
  mkdirSync(join(OUT, 'toolchain', 'clang-v3'), { recursive: true });
  mkdirSync(join(OUT, 'packs'), { recursive: true });
  const manifest = {};
  for (const [dest, source, expected] of ASSETS) {
    process.stdout.write(`Fetch ${dest}... `);
    let bytes = await fetchBytes(BASE + source.split('/').map(encodeURIComponent).join('/'));
    if (expected && sha256(bytes) !== expected) throw new Error(`${dest}: SHA-256 mismatch`);
    if (dest.endsWith('.tar.gz')) {
      let tar;
      try { tar = brotliDecompressSync(bytes); } catch (e) { throw new Error(`${dest}: brotli decode failed (${e.message})`); }
      bytes = gzipSync(tar, { level: 9 });
    }
    writeFileSync(join(OUT, dest), bytes);
    manifest[dest] = { sha256: sha256(bytes), bytes: bytes.length };
    console.log(`${bytes.length} B`);
  }
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({
    reference: `https://github.com/danish9661/arduino-compiler-wasm/tree/${REF}`,
    license: 'MIT glue + Apache-2.0-with-LLVM-exceptions clang.wasm; see vendor/compiler/clang/LICENSE*',
    assets: manifest
  }, null, 2));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
