# Clang-WASM ветка (пилот RP2040 + STM32F103)

Старые семейства (AVR/ESP8266/ESP32) остаются на GCC-WASM паках и
`src/`-компиляторе. Новые семейства используют `clang.wasm` + `ld.lld`:
ядра и библиотеки собраны нативным GCC заранее, в браузере компилируется
скетч и линкуется с готовыми архивами.

## Что уже подключено

- `src/clang-runtime/` — runtime из arduino-compiler-wasm (MIT; см.
  `LICENSE.arduino-compiler-wasm`), с `worker.js`, `toolchain.js`,
  `full-worker.js`, `elf-package.js` и зависимостями.
- `clang.wasm` — Apache-2.0 with LLVM exceptions, см. `src/clang-runtime/LICENSE-LLVM.txt`.
- Проекты используют минимальные паки:
  - RP2040 Pico: core pack + family layer, результат `.uf2`;
  - STM32F103C8 Blue Pill: core pack + stm32 sysroot, результат `.bin`.
- Клиент проектов: `vendor/compiler/clang/index.js`; он поднимает этот worker
  и отдаёт результат через общий контракт (`uf2` / `bin`).

## CI

`workflow_dispatch` workflow `.github/workflows/clang-packs.yml` вызывает
`scripts/fetch-clang-packs.mjs`: он фиксирует коммит референса, проверяет
SHA-256 исходных `.tar.br` и перекодирует паки в `.tar.gz` для браузера.
Это bootstrap-подготовка минимальных паков Pico/Blue Pill.

Собственные native GCC паки теперь собираются в GitHub Actions:

- `clang-packs-native.yml` — STM32F103C8 Blue Pill: ставит STM32 core 2.12.0
  с arm-none-eabi-gcc 14.2.1, пересобирает пак из native GCC harvest;
- `clang-packs-native-rp2040.yml` — RP2040 Pico: ставит arduino-pico 6.0.0,
  собирает canary нативным GCC, исправляет include-дерево (C++ заголовки без
  расширения и ArduinoCore-API) и публикует готовый пак.

## MIK32 и Rudiron (native GCC packs)

- `clang-packs-native-mik32-pack.yml` — все 6 плат Elron MIK32 (BSP 0.5.4,
  riscv-none-elf-gcc 14.2.0-2), artifact `clang-native-mik32-packs`;
- `clang-packs-native-rudiron-pack.yml` — `Rudiron:MDR32F9Qx:rudiron` (ядро
  2.5.0, arm-none-eabi-gcc 10.3-2021.10), artifact `clang-native-rudiron-pack`;
- харвестер `scripts/clang-packs/build-native-core.mjs` (MIT-формат
  arduino-compiler-wasm, `pack-format.mjs`), офлайн-верификатор
  `scripts/clang-packs/verify-native-packs.mjs`; индексы закреплены в
  `scripts/clang-packs/indices/` (живой Elron-индекс откатился на 0.5.3);
- runtime: `full-worker.js` ведёт `generic-mik32`/`generic-rudiron` через
  `planBuild`; `elf-package.js` получил ограниченные окна `flashSections`
  (MIK32: flash выше RAM), `mik32 → Intel HEX`, `rudiron → BIN @ 0x08000000`;
- детали, флаги и ABI-оговорки — `docs/clang-wasm-rudiron-mik32.md`.

## Что дальше

- подключить паки в `index.js`/`toolchain.js` и UI (сейчас — artifacts +
  plan-driven `cfg`);
- библиотечные паки для MIK32/Rudiron, дедуп общих заголовков в family-layer;
- собственный native GCC pack builder для STM32F1 и RP2040 (вместо bootstrap);
- после стабилизации — опциональный перенос ESP32 на этот же Clang-путь.
