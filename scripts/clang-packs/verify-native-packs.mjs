#!/usr/bin/env node
// Offline verification of native core packs produced by build-native-core.mjs.
// Usage: node scripts/clang-packs/verify-native-packs.mjs <out dir> [--manifest <file>]
import fs from 'node:fs';
import path from 'node:path';
import { verifyPackBuffer, sha256 } from './pack-format.mjs';

const args = process.argv.slice(2);
const dir = args[0];
if (!dir) { console.error('usage: verify-native-packs.mjs <out dir> [--manifest <file>]'); process.exit(2); }
const manifestAt = args.includes('--manifest') ? args[args.indexOf('--manifest') + 1] : null;
const packs = [];
function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name === 'pack.tar.br') packs.push(p);
  }
}
walk(path.resolve(dir));
packs.sort();
if (!packs.length) { console.error('no pack.tar.br under ' + dir); process.exit(1); }
let bad = 0;
const entries = [];
for (const p of packs) {
  const buf = fs.readFileSync(p);
  const v = verifyPackBuffer(buf);
  const rel = path.relative(path.resolve(dir), p).split(path.sep).join('/');
  if (!v.ok) { bad++; console.log('FAIL ' + rel + ': ' + v.errors.join('; ')); continue; }
  const { meta, plan } = v;
  console.log('OK ' + meta.family + ' ' + meta.fqbn + ' flagsHash=' + meta.flagsHash + ' files=' + v.stats.files + ' bytes=' + buf.length);
  entries.push({ path: rel, family: meta.family, fqbn: meta.fqbn, board: meta.fqbn.split(':').pop(), coreVersion: meta.coreVersion,
    flagsHash: meta.flagsHash, bytes: buf.length, sha256: sha256(buf), counts: meta.counts, target: plan.target });
}
if (manifestAt) {
  fs.mkdirSync(path.dirname(path.resolve(manifestAt)), { recursive: true });
  fs.writeFileSync(manifestAt, JSON.stringify({ schema: 1, packs: entries }, null, 2) + '\n');
  console.log('manifest: ' + manifestAt);
}
console.log('verified ' + (packs.length - bad) + '/' + packs.length + ' packs');
if (bad) process.exit(1);
