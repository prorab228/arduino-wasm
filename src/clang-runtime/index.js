// Clang-WASM toolchain for families that are not built with arduino-wasm's
// GCC-WASM packs. Ported from danish9661/arduino-compiler-wasm (MIT); see
// LICENSE.arduino-compiler-wasm in this directory.
//
// The worker compiles the sketch with clang.wasm + ld.lld against immutable
// core packs prebuilt by native GCC in CI. It is deliberately a separate
// worker from arduino-wasm/worker.js: the old GCC path is not touched.

import { normalizeSourceLibraries, selectSourceLibrariesForCompilation } from '../avr/core.js';

const LABEL = 'Clang-WASM';
const DEFAULT_TIMEOUT_MS = 180000;

const enc = new TextEncoder();

function asset(name) {
    return new URL(`./${name}`, import.meta.url).href;
}

const PACKS = Object.freeze({
    rp2040: {
        fqbn: 'rp2040:rp2040:rpipico',
        board: 'pico',
        family: 'rp2040',
        mode: 'generic-rp2040',
        packs: [{
            name: 'rp2040-pico-full',
            key: 'rp2040-rpipico',
            kind: 'core',
            url: asset('packs/rp2040-pico-core.tar.gz'),
            bytes: 5641564,
            sha256: '6477476435722efde7abbf4cb0831fa7da5dc9d09d983586fb60ba47b4914e2d',
            layers: [{
                role: 'family',
                key: 'rp2040-family-full-08538b98',
                url: asset('packs/rp2040-family.tar.gz'),
                bytes: 14498201,
                sha256: '0287f74608278cfc648c01ebb00823fa5457cc6d35cd1338502734d2b141ce8a'
            }]
        }]
    },
    stm32: {
        fqbn: 'STMicroelectronics:stm32:GenF1:pnum=BLUEPILL_F103C8',
        board: 'f1',
        family: 'stm32',
        mode: 'stm32',
        packs: [{
            name: 'stm32-f1-bluepill_f103c8',
            key: 'stm32-f1-bluepill_f103c8',
            kind: 'core',
            url: asset('packs/stm32-bluepill-f103c8.tar.gz'),
            bytes: 5004339,
            sha256: '8ed7121555716d366c58aaf44d4ebe19044aa05d8814fb90438f0fc21e0a5422',
            flagsHash: '5509950b606e82383096084c534246b28c5d994fdf2d85110996ea9b3d911377',
            cleanPaths: true
        }]
    }
});

function asBytes(value) {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    if (Array.isArray(value)) return Uint8Array.from(value);
    return null;
}

function prepareSource(code) {
    const source = String(code ?? '');
    if (/^\s*#\s*include\s*[<"]Arduino\.h[">]/m.test(source)) return source;
    return `#include <Arduino.h>\n${source}`;
}

function toDiagnostics(result) {
    const output = [];
    const raw = result?.error?.stderr || '';
    const fileRe = /([^\n:]+):(\d+):(\d+):\s*(fatal error|error|warning):\s*(.+)/g;
    let match;
    while ((match = fileRe.exec(raw))) {
        output.push({
            file: match[1].trim(),
            line: Number(match[2]),
            column: Number(match[3]),
            severity: match[4] === 'warning' ? 'warning' : 'error',
            message: match[5].trim()
        });
    }
    if (!output.length && !result?.ok && result?.error?.message) {
        output.push({
            file: null, line: null, column: null, severity: 'error',
            message: String(result.error.message)
        });
    }
    return output;
}

export function mapClangResult(result, engine) {
    const packaged = result?.packaged;
    const data = asBytes(packaged?.bytes);
    const ok = Boolean(result?.ok && data && data.length);
    const errorText = ok ? '' : [
        result?.error?.message,
        result?.error?.stderr
    ].filter(Boolean).join('\n').slice(0, 8000);
    const diagnostics = toDiagnostics(result);
    return {
        ok,
        diagnostics,
        ...(ok ? {
            firmware: {
                name: packaged.name,
                address: Number(packaged.baseAddress) || 0,
                data
            }
        } : {}),
        error: errorText,
        flashBytes: packaged?.size ?? result?.artifact?.size ?? 0,
        elapsedMs: Number(result?.totalMs) || 0,
        log: Array.isArray(result?.steps)
            ? result.steps.map(s => `${s.name}: exit ${s.exit}${s.stderr ? '\n' + s.stderr : ''}`).join('\n')
            : '',
    };
}

function sourceLibraryZips(request, source) {
    try {
        const normalized = normalizeSourceLibraries(request.sourceLibraries || []);
        const extra = Array.isArray(request.files) ? request.files : [];
        const active = selectSourceLibrariesForCompilation(source, normalized, extra);
        return active.map((library) => ({
            name: library.name,
            files: (library.files || []).map((file) => ({
                name: file.path,
                bytes: Uint8Array.from(enc.encode(String(file.content ?? '')))
            }))
        }));
    } catch (_) {
        return [];
    }
}

export class ClangCompilerClient {
    constructor(engine, options = {}) {
        this._engine = engine;
        this._workerUrl = options.workerUrl || new URL('./worker.js', import.meta.url).href;
        this._worker = null;
        this._pending = new Map();
        this._seq = 0;
    }

    _ensureWorker() {
        if (this._worker) return this._worker;
        const w = new Worker(this._workerUrl, { type: 'module' });
        w.onmessage = (event) => {
            const msg = event.data || {};
            const pending = this._pending.get(msg.id);
            if (!pending) return;
            if (msg.type === 'progress') {
                const detail = String(msg.detail || '');
                if (/^clang\.wasm: [\d.]+ \/ [\d.]+ MB/.test(detail)) return;
                try {
                    pending.onProgress?.({
                        stage: 'clang', phase: msg.phase || 'compile',
                        message: `${LABEL}: ${detail || msg.phase || ''}`,
                        detail, percent: Number(msg.percent) || 0
                    });
                } catch (_) {}
                return;
            }
            if (msg.type !== 'result') return;
            this._pending.delete(msg.id);
            clearTimeout(pending.timer);
            pending.resolve(msg);
        };
        w.onerror = (event) => {
            const error = new Error(`${LABEL}: worker error: ${event.message || 'unknown error'}`);
            for (const [id, pending] of this._pending) {
                clearTimeout(pending.timer);
                pending.reject(error);
                this._pending.delete(id);
            }
        };
        this._worker = w;
        return w;
    }

    compile(request, options = {}) {
        const engine = request.engine || this._engine;
        const config = PACKS[engine];
        if (!config) return Promise.reject(new Error(`${LABEL}: неизвестный engine «${engine}»`));
        const { signal, timeoutMs = DEFAULT_TIMEOUT_MS, onProgress = null } = options;
        if (signal?.aborted) {
            const error = new Error('Компиляция отменена');
            error.name = 'AbortError';
            return Promise.reject(error);
        }
        const worker = this._ensureWorker();
        const id = ++this._seq;
        const source = prepareSource(request.code);
        const cfg = {
            ...config,
            compilerBackend: 'clang',
            framework: 'arduino',
            tabs: [],
            libs: [],
            zips: sourceLibraryZips(request, request.code),
            options: [],
            note: 'Clang-WASM: compile artifact only'
        };
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this._pending.delete(id);
                const error = new Error(`${LABEL}: превышено время компиляции (${timeoutMs} мс)`);
                error.code = 'compile-timeout';
                reject(error);
            }, timeoutMs);
            const abort = () => {
                this._pending.delete(id);
                clearTimeout(timer);
                const error = new Error('Компиляция отменена');
                error.name = 'AbortError';
                reject(error);
            };
            signal?.addEventListener?.('abort', abort, { once: true });
            this._pending.set(id, {
                timer,
                onProgress,
                resolve: (msg) => {
                    signal?.removeEventListener?.('abort', abort);
                    resolve(mapClangResult(msg, engine));
                },
                reject: (error) => {
                    signal?.removeEventListener?.('abort', abort);
                    reject(error);
                }
            });
            worker.postMessage({
                type: 'build', id, mode: 'fqbn',
                source,
                cfg
            });
        });
    }

    dispose() {
        for (const pending of this._pending.values()) clearTimeout(pending.timer);
        this._pending.clear();
        try { this._worker?.terminate(); } catch (_) {}
        this._worker = null;
    }
}
