#!/usr/bin/env node
// Разрезает единый pack arduino-wasm на пакеты по семействам микроконтроллеров.
// Исходник — распакованный pack из upstream release pack-2026.12.14.
//
//   node scripts/split-pack.mjs <pack-dir> [--out packages]
//
// В каждый пакет попадают только файлы, достижимые из манифестов его плат:
// обычные ссылки files/..., ссылки внутри JSON-файлов (rebuild/header indexes)
// и 32-символьные хэши lazy-link (h → files/<hash>.o). Файлы в исходном
// архиве хранятся как Brotli (.br), их имена в манифестах канонические.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outFlag = args.indexOf('--out');
const outDir = path.resolve(outFlag >= 0 ? args[outFlag + 1] : path.join(ROOT, 'packages'));
const packDirArg = args.find((arg, index) => arg !== '--out' && index !== outFlag + 1);
if (!packDirArg) {
    console.error('usage: node scripts/split-pack.mjs <pack-dir> [--out packages]');
    process.exit(1);
}
const packDir = path.resolve(packDirArg);

const FAMILIES = {
    avr: { title: 'AVR', boards: ['uno', 'nano', 'nano-old', 'mega', 'leonardo'] },
    esp32: { title: 'ESP32', boards: ['esp32dev', 'esp32-s3', 'esp32-c3', 'esp32-c6', 'nano-esp32'] },
    esp8266: { title: 'ESP8266', boards: ['nodemcu', 'd1-mini'] }
};

const index = JSON.parse(fs.readFileSync(path.join(packDir, 'index.json'), 'utf8'));
const canonicalFiles = fs.readdirSync(path.join(packDir, 'files'))
    .map(file => file.endsWith('.br') ? file.slice(0, -3) : file);
const byHash = new Map();
for (const file of canonicalFiles) {
    const hash = file.split('.')[0];
    if (!byHash.has(hash)) byHash.set(hash, []);
    byHash.get(hash).push(file);
}

function collectRefs(value, refs) {
    if (typeof value === 'string' && value.startsWith('files/')) refs.add(value);
    else if (typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) && byHash.has(value)) {
        for (const file of byHash.get(value)) refs.add(`files/${file}`);
    } else if (Array.isArray(value)) {
        for (const item of value) collectRefs(item, refs);
    } else if (value && typeof value === 'object') {
        for (const item of Object.values(value)) collectRefs(item, refs);
    }
}

function readJsonFile(file) {
    const raw = path.join(packDir, file);
    const data = fs.existsSync(raw) ? fs.readFileSync(raw) : zlib.brotliDecompressSync(fs.readFileSync(`${raw}.br`));
    return JSON.parse(data.toString('utf8'));
}

function collectClosure(boardId) {
    const refs = new Set();
    collectRefs(readJsonFile(index.boards[boardId]), refs);
    const expanded = new Set();
    const pending = [...refs].filter(ref => ref.endsWith('.json'));
    while (pending.length > 0) {
        const ref = pending.pop();
        if (expanded.has(ref)) continue;
        expanded.add(ref);
        collectRefs(readJsonFile(ref), refs);
        for (const next of refs) {
            if (next.endsWith('.json') && !expanded.has(next)) pending.push(next);
        }
    }
    return refs;
}

function copyFile(source, target) {
    const raw = path.join(packDir, source);
    if (fs.existsSync(raw)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(raw, target);
    }
    if (fs.existsSync(`${raw}.br`)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(`${raw}.br`, `${target}.br`);
    }
}

function packageJson(family, boardIds) {
    return {
        name: `@prorab228/arduino-wasm-pack-${family}`,
        version: '0.1.0',
        description: `Prebuilt ${FAMILIES[family].title} pack for @prorab228/arduino-wasm `
            + `(${boardIds.join(', ')})`,
        private: false,
        files: ['index.json', 'licenses.json', 'boards', 'files', 'README.md'],
        license: 'SEE LICENSE IN licenses.json',
        repository: {
            type: 'git',
            url: 'git+https://github.com/prorab228/arduino-wasm.git',
            directory: `packages/pack-${family}`
        },
        publishConfig: { access: 'public' }
    };
}

for (const [family, config] of Object.entries(FAMILIES)) {
    const targetDir = path.join(outDir, `pack-${family}`);
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(targetDir, 'boards'), { recursive: true });

    const boardIds = config.boards.filter(id => index.boards[id]);
    if (boardIds.length !== config.boards.length) {
        throw new Error(`${family}: в pack не хватает плат`);
    }
    const familyIndex = {
        format: index.format,
        packVersion: index.packVersion,
        boards: Object.fromEntries(boardIds.map(id => [id, index.boards[id]])),
        licenses: index.licenses
    };
    fs.writeFileSync(path.join(targetDir, 'index.json'), JSON.stringify(familyIndex, null, 1) + '\n');

    const refs = new Set();
    for (const boardId of boardIds) {
        const manifest = readJsonFile(index.boards[boardId]);
        if (manifest.arch !== family) throw new Error(`${boardId}: arch=${manifest.arch}, ожидался ${family}`);
        copyFile(index.boards[boardId], path.join(targetDir, index.boards[boardId]));
        for (const ref of collectClosure(boardId)) refs.add(ref);
    }
    for (const ref of refs) {
        copyFile(ref, path.join(targetDir, ref));
        if (!fs.existsSync(path.join(targetDir, ref)) && !fs.existsSync(path.join(targetDir, `${ref}.br`))) {
            throw new Error(`${family}: не найден файл ${ref}`);
        }
    }
    copyFile(index.licenses, path.join(targetDir, index.licenses));
    fs.writeFileSync(path.join(targetDir, 'package.json'), JSON.stringify(packageJson(family, boardIds), null, 2) + '\n');
    fs.writeFileSync(path.join(targetDir, 'README.md'), [
        `# @prorab228/arduino-wasm-pack-${family}`,
        '',
        `Prebuilt **${config.title}** pack for the [@prorab228/arduino-wasm](${ 'https://github.com/prorab228/arduino-wasm' }) fork.`,
        '',
        `Boards: ${boardIds.map(id => `\`${id}\``).join(', ')}.`,
        '',
        `Pack version: \`${index.packVersion}\`. Extracted from the upstream release asset by`,
        '`scripts/split-pack.mjs`. The directory is a pack root: point `packBaseUrl` at it',
        '(with a trailing slash) or serve it as static files. Data files are Brotli-compressed',
        '(`files/<name>.br`); manifests use the canonical `files/<name>` URLs.',
        '',
        '## License',
        '',
        'The runtime source in the parent repository is MIT. This pack contains prebuilt',
        'third-party toolchains, frameworks and libraries under GPL/LGPL/Apache/other terms.',
        'See `licenses.json` for the exact component list and do not relicense the pack as MIT.',
        ''
    ].join('\n'));
    const count = fs.readdirSync(path.join(targetDir, 'files')).length;
    console.log(`${family}: ${boardIds.length} boards, ${count} files, ${refs.size} refs`);
}
