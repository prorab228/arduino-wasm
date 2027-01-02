#!/usr/bin/env node
// Native GCC core-pack harvester for Elron MIK32 (all six boards) and
// Rudiron (board `rudiron`).
//
// The pack format (pack.tar.br with meta.json/plan.json, headers, objects and
// flagsHash) and the general harvest flow are adapted from
// danish9661/arduino-compiler-wasm packs/build-cores.mjs at
// 485a2359495d5bfa601d838ac961fb34346ffab3 (MIT; see
// src/clang-runtime/LICENSE.arduino-compiler-wasm). The RP2040-specific
// profile is replaced by the per-family profiles below.
//
// Nothing here invents a flag: the sketch compile argv and defines are read
// from arduino-cli's compile_commands.json, the native link inputs and the
// GCC runtime archives from the linker map / -print-file-name, and the linker
// script from the installed core. The only generated objects are the
// {{PLACEHOLDERS}} contract and the ld.lld argv derived from the native link.
//
// Usage:
//   node scripts/clang-packs/build-native-core.mjs --family mik32 \
//        --board aceUno8Mb --core 0.5.4 --out dist/packs
//   node scripts/clang-packs/build-native-core.mjs --family mik32 \
//        --all-boards --core 0.5.4 --out dist/packs
//   node scripts/clang-packs/build-native-core.mjs --family rudiron \
//        --board rudiron --core 2.5.0 --out dist/packs
//
// Environment:
//   ARDUINO_CLI         path to arduino-cli (default ~/bin/arduino-cli)
//   ARDUINO_CLI_CONFIG  optional --config-file argument
//   ARDUINO_DATA_DIR    arduino-cli data dir (default ~/.arduino15)
//   SOURCE_DATE_EPOCH   pins meta.builtAt (default 1970-01-01T00:00:00Z)

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import {
  PACK_FILE, sha256, canonicalJSON, flagsHash, planBytes, fileHashes, serializePack, verifyPackBuffer,
} from './pack-format.mjs';

const CLI = process.env.ARDUINO_CLI || path.join(os.homedir(), 'bin', 'arduino-cli');
const CLI_CONFIG = process.env.ARDUINO_CLI_CONFIG || '';
const DATA_DIR = process.env.ARDUINO_DATA_DIR || path.join(os.homedir(), '.arduino15');
const PACKAGES = path.join(DATA_DIR, 'packages');
const ARDUINO_CLI_VERSION = '1.5.1';

// The MIK32 sketch is the same canary the successful native-probe workflow
// builds; pin 0 exists on every one of the six boards (LED_BUILTIN does not).
const BLINK_PIN0 = [
  '#include <Arduino.h>',
  'void setup() { pinMode(0, OUTPUT); }',
  'void loop() { digitalWrite(0, HIGH); delay(100); digitalWrite(0, LOW); delay(100); }',
  '',
].join('\n');

// ld.lld accepts the GNU linker script only after a pack-local, semantics-
// preserving transform. GNU ld is more permissive about three things:
//   * `.init_array (READONLY)` - not an LLD output-section keyword.
//   * NOBITS RAM sections after `.data` inherit a flash LMA and GNU allows
//     that LMA range to overlap the explicitly AT()'d `.ram_text` (NOBITS has
//     no file bytes). LLD rejects the overlap; giving those NOBITS sections
//     AT(ADDR(.name)) keeps their VMA and drops only a meaningless load range.
//   * `.heap`/`.stack` contain only `. +=`; LLD infers PROGBITS for them and
//     would copy zero bytes to flash. `(NOLOAD)` restores GNU's SHT_NOBITS.
function lldTransformSpifiCpp(text) {
  const before = text;
  let t = text.replace(/\s*\(READONLY\)/g, '');
  t = t.replace(/\.(tdata|tbss|sbss|bss)\s*:\s*\{/g, (m, n) => `.${n} : AT(ADDR(.${n})) {`);
  t = t.replace(/\.heap\s*:\s*\{/, '.heap (NOLOAD) : {');
  t = t.replace(/\.stack\s+(ORIGIN\(ram\)\s*\+\s*LENGTH\(ram\)\s*-\s*STACK_SIZE)\s*:/, '.stack $1 (NOLOAD) :');
  if (t === before || /\(READONLY\)/.test(t)) throw new Error('spifi_cpp.ld LLD transform did not apply');
  return t;
}

const FAMILIES = Object.freeze({
  mik32: {
    id: 'mik32',
    vendor: 'Elron',
    arch: 'MIK32_Amur',
    version: '0.5.4',
    boards: ['aceUno8Mb', 'aceUno16Mb', 'aceUno32Mb', 'aceNano', 'elsomik', 'start-mik32-v1'],
    target: 'riscv32-unknown-elf',
    // The BSP recipe runs `objcopy -O ihex` for the COM uploader.
    packageKind: 'hex',
    canary: BLINK_PIN0,
    // GCC-only options clang.wasm rejects; they do not carry ABI meaning here.
    dropArgs: ['-fabi-version=0'],
    // GCC prepends these crt objects on the link line (none for
    // -nostartfiles MIK32).
    crtPrefix: [],
    crtSuffix: [],
    transformLinkerScript: lldTransformSpifiCpp,
    linkerScriptTransform: 'pack-local spifi_cpp.ld: strip (READONLY); NOBITS .tdata/.tbss/.sbss/.bss get AT(ADDR(.name)); .heap/.stack become (NOLOAD)',
    notes: [
      'ABI flags and defines harvested verbatim from arduino-cli compile_commands.json (Elron:MIK32_Amur 0.5.4, riscv-none-elf-gcc 14.2.0-2).',
      "GCC-only '-fabi-version=0' dropped for clang; every ABI-relevant flag stays in plan.abiFlags and flagsHash.",
      'ld.lld argv derived from the native riscv-none-elf-g++ link line: -T -> --script, -Wl, prefixes stripped, -Map/-Xlinker/-nostartfiles/-L/--no-warn-rwx-segments dropped; --whole-archive core.a kept.',
      'RISC-V newlib/libstdc++/libgcc/libgloss archives and GCC sysroot headers harvested from the pinned toolchain map; listed explicitly because ld.lld is called directly.',
      '--target=riscv32-unknown-elf and -isystem-style GCC include dirs added to the compile step so clang finds the harvested headers.',
    ],
  },
  rudiron: {
    id: 'rudiron',
    vendor: 'Rudiron',
    arch: 'MDR32F9Qx',
    version: '2.5.0',
    boards: ['rudiron'],
    target: 'thumbv7m-none-eabi',
    // arm-none-eabi-objcopy -O binary is the second official recipe; the HEX
    // (0x08000000 extended linear address) is produced by the same sections.
    packageKind: 'bin',
    canary: BLINK_PIN0,
    // Obsolete APCS frame / interworking switches: GCC accepts them, clang
    // 22 rejects them, and they are no-ops for Cortex-M3 code generation.
    dropArgs: ['-mapcs-frame', '-mthumb-interwork'],
    // GCC 10.3 arm-none-eabi typedefs uint32_t/int32_t as unsigned long/long
    // (and int_fast16_t as int). clang.wasm predefines __UINT32_TYPE__ as
    // unsigned int, which would mangle Rudiron::CLK::delay_millis(uint32_t)
    // differently and leave the symbol undefined. These are the ARM GCC type
    // macros whose meaning differs from clang's predefines (compared with
    // `gcc -dM -E` on both compilers); values use GCC's own spelling.
    compatDefines: [
      '-D__INT32_TYPE__=long int',
      '-D__UINT32_TYPE__=long unsigned int',
      '-D__INT_LEAST32_TYPE__=long int',
      '-D__UINT_LEAST32_TYPE__=long unsigned int',
      '-D__INT_FAST8_TYPE__=int',
      '-D__INT_FAST16_TYPE__=int',
      '-D__UINT_FAST8_TYPE__=unsigned int',
      '-D__UINT_FAST16_TYPE__=unsigned int',
      '-D__WINT_TYPE__=unsigned int',
      '-D__SIG_ATOMIC_TYPE__=int',
      '-D__CHAR32_TYPE__=long unsigned int',
      '-D__INT32_C(c)=c##L',
      '-D__UINT32_C(c)=c##UL',
    ],
    // GCC 10.3 newlib-nano driver adds these around the user objects.
    crtPrefix: ['crti.o', 'crtbegin.o', 'crt0.o'],
    crtSuffix: ['crtend.o', 'crtn.o'],
    notes: [
      'ABI flags and defines harvested verbatim from arduino-cli compile_commands.json (Rudiron:MDR32F9Qx:rudiron 2.5.0, arm-none-eabi-gcc 10.3-2021.10).',
      "GCC-only '-mapcs-frame' and '-mthumb-interwork' dropped for clang (no-op on Cortex-M3); ABI-relevant flags stay in plan.abiFlags and flagsHash.",
      'ld.lld argv derived from the native arm-none-eabi-gcc link line: -T -> --script, -Wl, prefixes stripped, -Map/-L/--print-memory-usage/--cref/--check-sections dropped; --whole-archive core.a kept.',
      'newlib-nano runtime: libc_nano.a, libstdc++_nano.a, libm.a, libgcc.a, libnosys.a plus crt0/crti/crtbegin/crtend/crtn harvested from the pinned 10.3-2021.10 toolchain map and linked explicitly.',
      'crt objects mirror the native gcc ld input order: crti/crtbegin/crt0 before the sketch, crtend/crtn after the archives.',
    ],
  },
});

// ABI-affecting flags. Extends the reference regex with the options that
// occur in these two cores and really do change the generated ABI/code model:
// -mcmodel, -fabi-version, -fsigned-char, -fno-use-cxa-atexit, -Oz.
const ABI_FLAG_RE = /^(-(?:march|mabi|mcmodel|mcpu|mtune|mfpu|mfloat-abi|std|f(?:abi-version|signed-char|function-sections|data-sections|no-exceptions|no-rtti|no-threadsafe-statics|no-use-cxa-atexit|short-enums|no-lto)|O[0-3sgz]|Os|mthumb)\b|--target=)/;
export function abiFlagsFromHarvest(argv = []) {
  return argv.filter((a) => ABI_FLAG_RE.test(a));
}

function usage(msg) {
  if (msg) console.error(`build-native-core: ${msg}`);
  console.error('usage: node scripts/clang-packs/build-native-core.mjs --family <mik32|rudiron> (--board <id> | --all-boards) --core <version> --out <dir>');
  process.exit(2);
}

function parseArgv() {
  const o = {};
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === '--all-boards') o.allBoards = true;
    else if (['--family', '--board', '--fqbn', '--core', '--out'].includes(a)) {
      o[a.slice(2)] = process.argv[++i];
    } else usage(`unknown argument ${a}`);
  }
  if (!o.out) usage('--out is required');
  o.out = path.resolve(o.out);
  return o;
}

function run(argvList, { cwd, log } = {}) {
  const r = spawnSync(argvList[0], argvList.slice(1), {
    cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });
  const text = (r.stdout || '') + (r.stderr || '');
  if (log) fs.appendFileSync(log, `$ ${argvList.map((a) => JSON.stringify(a)).join(' ')}\n${text}\n[exit ${r.status}]\n\n`);
  if (r.error) throw new Error(`${path.basename(argvList[0])} failed: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${path.basename(argvList[0])} failed (${r.status}): ${text.slice(-3000)}`);
  return text;
}

function slug(fqbn) {
  return fqbn.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function walk(dir, fn) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, fn);
    else if (e.isFile()) fn(p);
  }
}

function readLines(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((s) => s.trim());
}

// Minimal shell-like tokenizer for the verbose GCC link line (Go quotes
// Windows paths with doubled backslashes; both POSIX and Windows lines parse).
function tokenize(line) {
  const out = [];
  let cur = '';
  let quote = false;
  let esc = false;
  for (const ch of line) {
    if (esc) { cur += ch; esc = false; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === '"') { quote = !quote; continue; }
    if (/\s/.test(ch) && !quote) { if (cur) out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function cliPrefix() {
  return CLI_CONFIG ? ['--config-file', CLI_CONFIG] : [];
}

/** Resolve a path to a pack-relative posix path if it is inside `dir`, else null. */
function relativeInside(abs, dir) {
  const rel = path.relative(path.resolve(dir), path.resolve(abs));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return rel === '' ? '' : null;
  return rel;
}
function toPosix(p) {
  return p.split(path.sep).join('/');
}

/**
 * Expand the database argv's @response files and classify their contents.
 * Returns {defines, includeDirs, responseFiles}.
 */
function expandDatabaseArgv(args) {
  const defines = [];
  const includeDirs = [];
  const responseFiles = [];
  let prefix = '';
  const consume = (list) => {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.startsWith('@')) {
        responseFiles.push(a);
        consume(readLines(a.slice(1)));
      } else if (a.startsWith('-D')) defines.push(a);
      else if (a === '-iprefix') prefix = list[++i];
      else if (a.startsWith('-iprefix')) prefix = a.slice(8);
      else if (a === '-iwithprefixbefore') includeDirs.push(prefix + list[++i]);
      else if (a.startsWith('-iwithprefixbefore')) includeDirs.push(prefix + a.slice(18));
      else if (a === '-I') includeDirs.push(list[++i]);
      else if (a.startsWith('-I')) includeDirs.push(a.slice(2));
      else if (a === '-isystem') includeDirs.push(list[++i]);
      else if (a.startsWith('-isystem')) includeDirs.push(a.slice(8));
      else if (a === '-iquote') includeDirs.push(list[++i]);
      else if (a.startsWith('-iquote')) includeDirs.push(a.slice(7));
      // everything else is not an include argument and is ignored here
    }
  };
  consume(args);
  return { defines, includeDirs, responseFiles };
}

function isIncludeOption(a) {
  return a === '-I' || a === '-isystem' || a === '-iquote' || a === '-iprefix' || a === '-iwithprefixbefore'
    || a.startsWith('-I') || a.startsWith('-isystem') || a.startsWith('-iquote')
    || a.startsWith('-iprefix') || a.startsWith('-iwithprefixbefore');
}

/**
 * The harvested sketch argv without dependency/include/define noise, ready for
 * clang: `--target=... -c <body> {{INCLUDES}} {{DEFINES}} {{IN}} -o {{OUT}}`.
 * `dropArgs` holds only options clang.wasm rejects (verified by probe runs).
 */
function compileBody(dbArgs, { sourcePath, objectPath, family }) {
  const body = [];
  const v = (s) => path.resolve(s).toLowerCase();
  const src = v(sourcePath);
  const obj = v(objectPath);
  for (let i = 0; i < dbArgs.length; i++) {
    const a = dbArgs[i];
    if (a === '-c' || a === '-pipe' || a === '-MMD' || a === '-MD' || a === '-MP'
      || a === '-Wno-psabi' || a === '-Wno-volatile') continue;
    if (a === '-o' || a === '-MF' || a === '-MT' || a === '-MQ') { i++; continue; }
    if (isIncludeOption(a)) {
      if (a === '-I' || a === '-isystem' || a === '-iquote' || a === '-iprefix' || a === '-iwithprefixbefore') i++;
      continue;
    }
    if (a.startsWith('-D') || a.startsWith('@')) continue;
    if (v(a) === src || v(a) === obj) continue;
    if (family.dropArgs.includes(a)) continue;
    body.push(a);
  }
  return body;
}

/** GNU-ld link line from the arduino-cli --verbose log. */
function findLinkLine(logText) {
  const lines = String(logText).split(/\r?\n/);
  return lines.reverse().find((l) => l.includes('.elf') && l.includes('core.a') && l.includes('--whole-archive')) || null;
}

/**
 * Parse the native link line's direct object list. `core.a` is linked under
 * --whole-archive and is represented separately; every other .o that is not the
 * sketch object lives in build/core (variant objects), harvested under obj/.
 */
function directObjectsFromLinkLine(linkLine, { buildDir, coreBuildDir, packFiles, mapObject }) {
  const tokens = tokenize(linkLine);
  const direct = [];
  let inWhole = false;
  for (const t of tokens) {
    if (t === '-Wl,--whole-archive' || t === '--whole-archive') { inWhole = true; continue; }
    if (t === '-Wl,--no-whole-archive' || t === '--no-whole-archive') { inWhole = false; continue; }
    if (t.startsWith('-Wl,--whole-archive') || t.startsWith('--whole-archive')) { inWhole = true; if (!t.endsWith('.o') && !t.endsWith('.a')) continue; }
    if (!t.endsWith('.o')) continue;
    if (inWhole) continue; // objects pulled from an archive are not direct inputs
    if (t === '-o' || t === '-Map') continue;
    direct.push(mapObject(t));
  }
  if (!direct.includes('{{SKETCH_OBJ}}')) throw new Error('sketch object not found on the native link line');
  return direct;
}

/** Symbols/archives from the GNU ld map: every absolute .a / .o path that exists. */
function linkInputsFromMap(mapText) {
  const archives = [];
  const objects = [];
  const seen = new Set();
  for (const m of mapText.matchAll(/(?:[A-Za-z]:[\\/]|\/)[^\s()]*?\.(?:a|o)(?=[\s()]|$)/g)) {
    const p = m[0];
    if (seen.has(p)) continue;
    seen.add(p);
    if (!fs.existsSync(p)) continue; // map also prints symbol-derived pseudo names
    if (/\.a$/i.test(p)) archives.push(p);
    else objects.push(p);
  }
  return { archives, objects };
}

/** GCC's own #include search list for the harvested multilib flags. */
function compilerSystemIncludes(gxx, dbArgs, work) {
  const empty = path.join(work, 'sysroot-probe.cpp');
  const out = path.join(work, 'sysroot-probe.ii');
  fs.writeFileSync(empty, 'int arduino_wasm_sysroot_probe;\n');
  const mflags = dbArgs.filter((a) => /^-m/.test(a) && !/^-(?:MMD|MD|MP|MF|MT|MQ)/.test(a));
  const r = spawnSync(gxx, ['-E', '-v', '-x', 'c++', ...mflags, empty, '-o', out], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  const text = `${r.stdout || ''}${r.stderr || ''}`;
  const start = text.indexOf('#include <...> search starts here:');
  const end = text.indexOf('End of search list.', start);
  if (start < 0 || end < 0) throw new Error(`could not read gcc include search list (${r.status}): ${text.slice(-800)}`);
  const dirs = [];
  for (const raw of text.slice(start + '#include <...> search starts here:'.length, end).split(/\r?\n/)) {
    const line = raw.trim().replace(/\s+\(framework directory\)$/, '');
    if (line && fs.existsSync(line)) dirs.push(path.resolve(line));
  }
  return dirs;
}

function harvestCorePack({ familyId, board, coreVersion, out }) {
  const fam = FAMILIES[familyId];
  if (!fam) throw new Error(`unknown family ${familyId}`);
  if (!fam.boards.includes(board)) throw new Error(`[${familyId}] unknown board ${board} (known: ${fam.boards.join(', ')})`);
  const fqbn = `${fam.vendor}:${fam.arch}:${board}`;
  const coreDir = path.join(PACKAGES, fam.vendor, 'hardware', fam.arch, coreVersion);
  if (!fs.existsSync(coreDir)) throw new Error(`core not installed: ${coreDir}`);
  const archRoot = path.resolve(coreDir, '..', '..');
  const work = path.join(out, '.work', slug(fqbn));
  const build = path.join(work, 'build');
  const sketchDir = path.join(work, 'canary');
  fs.mkdirSync(sketchDir, { recursive: true });
  // Always compile from a clean build dir: an incremental rebuild emits only
  // changed TUs, which would make compile_commands.json non-deterministic.
  fs.rmSync(build, { recursive: true, force: true });
  fs.mkdirSync(build, { recursive: true });
  fs.writeFileSync(path.join(sketchDir, 'canary.ino'), fam.canary);

  const log = path.join(work, 'arduino-cli.log');
  run([CLI, ...cliPrefix(), 'compile', '-b', fqbn, '--build-path', build, sketchDir, '--verbose'], { log });

  // ---- exact flags/defines from the compilation database --------------------
  const cc = JSON.parse(fs.readFileSync(path.join(build, 'compile_commands.json'), 'utf8'));
  const sketchEntry = cc.find((e) => /\.ino\.cpp$/.test(e.file));
  if (!sketchEntry) throw new Error('sketch TU missing from compile_commands.json');
  const dbArgs = sketchEntry.arguments
    ? sketchEntry.arguments.slice(1)
    : tokenize(sketchEntry.command).slice(1);
  const gxx = sketchEntry.arguments ? sketchEntry.arguments[0] : tokenize(sketchEntry.command)[0];
  const gxxExe = fs.existsSync(gxx) ? gxx : gxx + '.exe';
  if (!fs.existsSync(gxxExe)) throw new Error(`harvested compiler not found: ${gxx}`);
  const toolchain = path.dirname(path.dirname(gxxExe));
  const binDir = path.dirname(gxxExe);

  const expanded = expandDatabaseArgv(dbArgs);
  const harvestedDefines = expanded.defines;
  const responseFiles = expanded.responseFiles;

  const sketchObject = path.join(build, 'sketch', path.basename(sketchEntry.file) + '.o');
  const body = compileBody(dbArgs, { sourcePath: sketchEntry.file, objectPath: sketchObject, family: fam });
  // clang.wasm otherwise advertises __GNUC__ 4.2.1. These cores branch on
  // __GNUC__ (Arduino.h "GCC >= 6.3 required"; itoa.h utoa(unsigned) vs
  // utoa(unsigned long)), so emulate the GCC version that built the core.
  const gccVersion = run([gxxExe, '-dumpfullversion']).trim().split(/\s+/).pop();
  if (!/^\d+(\.\d+)+$/.test(gccVersion)) throw new Error(`could not read gcc version from ${gxxExe}: ${gccVersion}`);
  const gnucArg = `-fgnuc-version=${gccVersion}`;
  // ARM GCC 10.3 newlib types uint32_t/int32_t as unsigned long/long int and
  // int_fast16_t as int. clang predefines __UINT32_TYPE__ as unsigned int, so
  // a function declared `f(uint32_t)` in the GCC-built core (Rudiron's
  // CLK::delay_millis) would mangle to a DIFFERENT symbol than the sketch's
  // call. Override only the predefined type macros whose meaning differs from
  // the GCC that built the core (empty for MIK32/RISC-V: same types).
  const compatDefines = fam.compatDefines ?? [];
  const defines = [...harvestedDefines, ...compatDefines];
  // ABI flags are taken from the clang body actually shipped (after dropping
  // GCC-only options), so flagsHash describes exactly what the browser runs.
  const clangAbiFlags = abiFlagsFromHarvest(body);
  const clangFlagsHash = flagsHash({ flags: clangAbiFlags, defines });
  const compileStep = {
    id: 'sketch', tool: 'clang',
    argv: ['--target=' + fam.target, gnucArg, '-c', ...body, '{{INCLUDES}}', '{{DEFINES}}', '{{IN}}', '-o', '{{OUT}}'],
  };

  // ---- include dirs: database order, then the compiler's own system dirs ----
  const rawIncludeDirs = expanded.includeDirs.map((d) => path.resolve(sketchEntry.directory || work, d));
  const sysrootDirs = compilerSystemIncludes(gxxExe, dbArgs, work);
  const includeDirs = [];
  const addIncludeDir = (d) => {
    const n = path.resolve(d);
    if (!fs.existsSync(n) || !fs.statSync(n).isDirectory()) return;
    if (includeDirs.some((x) => path.resolve(x) === n)) return;
    includeDirs.push(n);
  };
  for (const d of rawIncludeDirs) addIncludeDir(d);
  for (const d of sysrootDirs) addIncludeDir(d);

  // ---- collect headers, preserving layout -----------------------------------
  const packFiles = {};
  const includeMap = new Map();
  let otherN = 0;
  const packDirFor = (abs) => {
    let rel = relativeInside(abs, coreDir);
    if (rel !== null) return path.posix.join('include', ...toPosix(rel).split('/').filter(Boolean));
    rel = relativeInside(abs, archRoot);
    if (rel !== null) return path.posix.join('include', ...toPosix(rel).split('/').filter(Boolean));
    rel = relativeInside(abs, toolchain);
    if (rel !== null) return path.posix.join('include/gcc', ...toPosix(rel).split('/').filter(Boolean));
    return path.posix.join('include/other', String(otherN++));
  };
  for (const d of includeDirs) {
    const packDir = packDirFor(d);
    const isGcc = packDir.startsWith('include/gcc/');
    includeMap.set(d, packDir);
    walk(d, (f) => {
      if (isGcc) {
        // GCC's C++ standard headers have no extension (vector, string, ...):
        // keep every regular header-tree file except binary leftovers.
        if (/\.(o|a|so|d|lo|la|gch)$/i.test(f)) return;
      } else if (!/\.(h|hpp|hh|hxx|inc)$/i.test(f)) return;
      const rel = path.relative(d, f).split(path.sep).join('/');
      packFiles[packDir + '/' + rel] = fs.readFileSync(f);
    });
  }
  const planIncludes = [];
  for (const d of includeDirs) {
    const p = includeMap.get(d);
    if (p && !planIncludes.includes(p)) planIncludes.push(p);
  }

  // ---- core.a, its members, every compiled core object ----------------------
  const coreA = path.join(build, 'core', 'core.a');
  if (!fs.existsSync(coreA)) throw new Error(`core archive not built: ${coreA}`);
  const arName = path.basename(gxxExe).replace(/g\+\+(\.exe)?$/i, 'ar$1');
  const ar = path.join(binDir, arName);
  if (!fs.existsSync(ar)) throw new Error(`ar not found next to the compiler: ${ar}`);
  const members = run([ar, 't', coreA]).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const memberDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kbb-coremembers-'));
  run([ar, 'x', coreA], { cwd: memberDir });
  for (const m of members) {
    const p = path.join(memberDir, m);
    if (fs.existsSync(p)) packFiles['obj/' + m] = fs.readFileSync(p);
  }
  // Repack deterministically (zero mtime/uid/gid): identical sources ->
  // identical archive bytes.
  const deterministicCoreA = path.join(work, 'core.deterministic.a');
  run([ar, 'rcsD', deterministicCoreA, ...members.map((m) => path.join(memberDir, m))]);
  packFiles['obj/core.a'] = fs.readFileSync(deterministicCoreA);
  fs.rmSync(memberDir, { recursive: true, force: true });
  // arduino-cli also links some core objects directly (e.g. MIK32 variant.c.o,
  // Rudiron's variant utility objects). Harvest every compiled core object
  // under its build-relative path so the browser can reproduce that root set.
  walk(path.join(build, 'core'), (f) => {
    if (!f.endsWith('.o')) return;
    const rel = path.relative(path.join(build, 'core'), f).split(path.sep).join('/');
    if (!packFiles['obj/' + rel]) packFiles['obj/' + rel] = fs.readFileSync(f);
  });
  const extracted = Object.keys(packFiles).filter((k) => k.startsWith('obj/') && k.endsWith('.o') && k !== 'obj/core.a').length;

  // ---- native link line -> direct objects, ld.lld argv ----------------------
  const cliText = fs.readFileSync(log, 'utf8');
  const linkLine = findLinkLine(cliText);
  if (!linkLine) throw new Error('link command not found in arduino-cli verbose log');
  const mapName = fs.readdirSync(build).find((f) => f.endsWith('.map'));
  const mapText = mapName ? fs.readFileSync(path.join(build, mapName), 'utf8') : '';
  const mapObject = (t) => {
    const abs = path.resolve(t);
    if (/\.ino\.cpp\.o$/.test(abs)) return '{{SKETCH_OBJ}}';
    const rel = relativeInside(abs, path.join(build, 'core'));
    if (rel !== null) {
      const p = '/obj/' + toPosix(rel);
      if (!packFiles['obj/' + toPosix(rel)]) throw new Error(`direct object not harvested: ${t}`);
      return p;
    }
    const relBuild = relativeInside(abs, build);
    const key = relBuild !== null ? toPosix(relBuild) : path.basename(abs);
    if (!packFiles['obj/' + key]) throw new Error(`direct object not harvested: ${t}`);
    return '/obj/' + key;
  };
  const variantDirectObjects = directObjectsFromLinkLine(linkLine, { buildDir: build, coreBuildDir: path.join(build, 'core'), packFiles, mapObject });
  if (!mapText) throw new Error('native linker map file not found');

  // GCC runtime archives and crt objects come from the factual link map.
  const seenArchives = new Set();
  const seenObjects = new Set();
  const inputs = linkInputsFromMap(mapText);
  const archives = [];
  const crtObjects = new Map();
  for (const p of inputs.archives) {
    if (path.resolve(p) === path.resolve(coreA)) continue; // core.a ships as /obj/core.a
    if (seenArchives.has(path.basename(p))) continue;
    seenArchives.add(path.basename(p));
    archives.push(p);
  }
  for (const p of inputs.objects) {
    const base = path.basename(p);
    if (!fam.crtPrefix.includes(base) && !fam.crtSuffix.includes(base)) continue;
    if (seenObjects.has(base)) continue;
    seenObjects.add(base);
    crtObjects.set(base, p);
  }
  for (const n of [...fam.crtPrefix, ...fam.crtSuffix]) {
    if (!crtObjects.has(n)) throw new Error(`crt object not found in the native link map: ${n}`);
  }
  for (const p of archives) packFiles['link/gcc/' + path.basename(p)] = fs.readFileSync(p);
  for (const [n, p] of crtObjects) packFiles['link/gcc/' + n] = fs.readFileSync(p);

  const artifactLibs = archives.map((p) => '/link/gcc/' + path.basename(p));
  for (const n of fam.crtSuffix) artifactLibs.push('/link/gcc/' + n);
  const directObjects = [
    ...fam.crtPrefix.map((n) => '/link/gcc/' + n),
    ...variantDirectObjects,
  ];
  // (variantDirectObjects starts with {{SKETCH_OBJ}}: dedupe keep-last in the
  // runtime therefore yields crtPrefix, sketch, variant objects.)

  // Linker script: the one the native link actually used.
  const linkTokens = tokenize(linkLine);
  let scriptAbs = null;
  for (let i = 0; i < linkTokens.length; i++) {
    const t = linkTokens[i];
    if (t === '-T' || t === '--script') { scriptAbs = linkTokens[i + 1]; break; }
    if (t.startsWith('-T') && t.length > 2) { scriptAbs = t.slice(2); break; }
    if (t.startsWith('--script=')) { scriptAbs = t.slice(9); break; }
  }
  if (!scriptAbs || !fs.existsSync(scriptAbs)) throw new Error(`native linker script not found on link line: ${scriptAbs}`);
  const scriptName = path.basename(scriptAbs);
  const scriptBytes = fs.readFileSync(scriptAbs);
  packFiles['link/' + scriptName] = fam.transformLinkerScript
    ? Buffer.from(fam.transformLinkerScript(scriptBytes.toString('utf8')), 'utf8')
    : scriptBytes;

  const linkStep = {
    id: 'link', tool: 'ld.lld',
    argv: [
      ...(fam.id === 'rudiron' ? ['-m', 'armelf'] : []),
      '--gc-sections', '--unresolved-symbols=report-all',
      '--script={{LINKER_SCRIPT}}', '-o', '{{OUT}}',
      '--start-group', '{{OBJS}}', '--whole-archive', '/obj/core.a', '--no-whole-archive', '{{LIBS}}', '--end-group',
    ],
  };
  const objcopyStep = fam.packageKind === 'hex'
    ? { id: 'objcopy', tool: 'llvm-objcopy', argv: ['-O', 'ihex', '{{IN}}', '{{OUT}}'] }
    : { id: 'objcopy', tool: 'llvm-objcopy', argv: ['-O', 'binary', '{{IN}}', '{{OUT}}'] };

  // ---- plan + meta + pack ----------------------------------------------------
  const plan = {
    schema: 1, kind: 'core', family: fam.id, fqbn, coreVersion, arduinoCli: ARDUINO_CLI_VERSION,
    target: fam.target, flagsHash: clangFlagsHash,
    defines, abiFlags: clangAbiFlags,
    abiCompat: {
      gccVersion,
      gnucVersionArg: gnucArg,
      typeMacroOverrides: compatDefines,
      note: 'clang.wasm must speak the same C++ ABI as the GCC-built core objects; only type macros that differ are overridden.',
    },
    responseFiles,
    includes: planIncludes,
    coreObjects: members,
    directObjects,
    libraries: ['/obj/core.a', ...artifactLibs],
    artifacts: {
      elf: '/build/app.elf',
      ...(fam.packageKind === 'hex' ? { hex: '/build/app.hex' } : { bin: '/build/app.bin' }),
      libs: artifactLibs,
      script: 'link/' + scriptName,
    },
    linkerScript: 'link/' + scriptName,
    steps: [compileStep, linkStep, objcopyStep],
    pack: { core: ['cores', fam.id, coreVersion, slug(fqbn), clangFlagsHash.slice(0, 8), PACK_FILE].join('/') },
    notes: fam.notes,
  };
  const meta = {
    schema: 1, kind: 'core', name: fam.id, version: coreVersion, family: fam.id, fqbn,
    coreVersion, flagsHash: clangFlagsHash, arduinoCliVersion: ARDUINO_CLI_VERSION,
    builtAt: process.env.SOURCE_DATE_EPOCH ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000).toISOString() : '1970-01-01T00:00:00.000Z',
    cliArgs: process.argv.slice(2),
    target: fam.target,
    linkerScriptTransform: fam.linkerScriptTransform ?? null,
    counts: { coreObjects: members.length, extractedObjects: extracted, headers: Object.keys(packFiles).filter((k) => k.startsWith('include/')).length },
    sourceHashes: {
      compileCommands: sha256(Buffer.from(canonicalJSON([...cc].sort((a, b) => a.file.localeCompare(b.file))))),
      buildOptions: sha256(fs.readFileSync(path.join(build, 'build.options.json'))),
      coreArchive: sha256(packFiles['obj/core.a']),
      linkerScript: sha256(packFiles['link/' + scriptName]),
    },
  };
  meta.files = fileHashes({ ...packFiles, 'plan.json': planBytes(plan) });
  const buf = serializePack({ meta, plan, files: packFiles });
  const verified = verifyPackBuffer(buf, { expectedFlagsHash: clangFlagsHash });
  if (!verified.ok) throw new Error(`self-verification failed: ${verified.errors.join('; ')}`);

  const packDir = path.join(out, 'cores', fam.id, coreVersion, slug(fqbn), clangFlagsHash.slice(0, 8));
  fs.mkdirSync(packDir, { recursive: true });
  fs.writeFileSync(path.join(packDir, PACK_FILE), buf);
  fs.writeFileSync(path.join(packDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
  fs.writeFileSync(path.join(packDir, 'plan.json'), JSON.stringify(plan, null, 2) + '\n');
  console.log(`pack: ${path.join(packDir, PACK_FILE)}  bytes=${buf.length}  flagsHash=${clangFlagsHash}`);
  console.log(`      ${fqbn}: core objects=${members.length} (extracted ${extracted}), headers=${meta.counts.headers}, defines=${defines.length}, abiFlags=${clangAbiFlags.length}`);
  console.log(`      ${fqbn}: directObjects=${directObjects.length}, libraries=${artifactLibs.length}, includes=${planIncludes.length}`);
  return { packDir, plan, meta, flagsHash: clangFlagsHash };
}

// ---- main ---------------------------------------------------------------------
const opts = parseArgv();
if (!opts.family) usage('--family is required');
const fam = FAMILIES[opts.family];
if (!fam) usage(`unknown family ${opts.family} (known: ${Object.keys(FAMILIES).join(', ')})`);
const coreVersion = opts.core || fam.version;
const boards = opts.allBoards ? fam.boards : (opts.board ? [opts.board] : []);
if (!boards.length) usage('--board or --all-boards is required');
let failed = false;
for (const board of boards) {
  try { harvestCorePack({ familyId: fam.id, board, coreVersion, out: opts.out }); }
  catch (e) { console.error(`FAIL ${fam.id}:${board}: ${e.message}`); failed = true; break; }
}
if (failed) process.exitCode = 1;
