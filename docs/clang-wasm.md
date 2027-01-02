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
Сейчас это bootstrap-подготовка минимальных паков Pico/Blue Pill. Следующий
этап — заменить её собственным native GCC build ядер (STM32duino / RP2040
core), с теми же именами и манифестом.

## Что дальше

- собственный native GCC pack builder для STM32F1 и RP2040 (вместо bootstrap);
- Rudiron (`rud_hub`/официальное ядро 2.5.0) и все платы MIK32 (ACE-UNO
  8/16/32Mb, ACE-NANO, ELSOMIK, START-MIK32);
- после стабилизации — опциональный перенос ESP32 на этот же Clang-путь.
