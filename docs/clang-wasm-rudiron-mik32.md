# Rudiron и MIK32: native GCC core packs для Clang-WASM

Статус: **native GCC core packs собираются и проверяются** (workflows
`clang-packs-native-mik32-pack.yml` и `clang-packs-native-rudiron-pack.yml`,
harvester `scripts/clang-packs/build-native-core.mjs`, runtime
`src/clang-runtime/full-worker.js` + `elf-package.js`). Каталожные descriptor'ы
в `index.js`/`toolchain.js` и библиотечные паки пока не добавлены: пак
подключается как обычный plan-driven core pack (`cfg.mode: 'generic-mik32'`
или `'generic-rudiron'`). Ниже — проверенные факты и то, что из них выросло.

## Rudiron

- Официальный дистрибутив (ядро 2.5.0): https://gitflic.ru/project/akvarius-rudiron/rudiron-distr
- GitHub-снимок ядра 2.3.2: https://github.com/yagirskiy/rud_hub
- Официальный package index: https://files.рудирон.рф/distribution/arduino/package_Rudiron_index.json
- Upstream StdPeriph: https://github.com/eldarkg/emdr1986x-std-per-lib
- Плата: FQBN `Rudiron:MDR32F9Qx:rudiron` (id `rudiron`, имя «Рудирон»),
  variant из меню CPU (`R10_20` по умолчанию, `R9_20`, `R9_16`).
- Cortex-M3, Flash 128 KiB @ 0x08000000, RAM 32 KiB @ 0x20000000, stack top
  0x20008000; `arm-none-eabi-gcc 10.3`, `-mcpu=cortex-m3 -mthumb`, soft float.
- Linker script: `cores/arduino/system/linker_scripts/MDR32F9Qx.ld`
  (ENTRY Reset_Handler, `.isr_vector KEEP` первым).
- Выход: HEX/BIN (`arm-none-eabi-objcopy -O ihex|binary`), compile-only.
- Лицензия: корневого LICENSE нет; часть файлов GPL-3.0-or-later, StdPeriph и
  CMSIS device/linker без явных заголовков. Пользователь 2027-01-02 явно
  разрешил публиковать производные паки Rudiron/MIK32 и взял лицензионный
  риск на себя; сохраняем уведомления/исходные ссылки в документации пака.

## MIK32 (Elron)

- BSP `elbear_arduino_bsp` v0.5.4: https://gitflic.ru/project/elron-tech/elbear_arduino_bsp
- ZIP BSP: https://files.elron.tech/arduino_tools/bsp/elbear_arduino_bsp-v0.5.4.zip
  (SHA-256 `64130173c91e53d62cef45bdf0e563fb357732fac9f76149deb90e35b63fb95d`)
- Индекс плат: https://elron.tech/files/package_elbear_beta_index.json
- Загрузчик: https://gitflic.ru/project/elron-tech/elbear_uploader (v0.2.2)
- Все 6 плат (packager `Elron:MIK32_Amur`, variant):

| board id | FQBN | Flash | variant |
|---|---|---|---|
| aceUno8Mb | `Elron:MIK32_Amur:aceUno8Mb` | 8 MiB | `elbear_ace_uno` |
| aceUno16Mb | `Elron:MIK32_Amur:aceUno16Mb` | 16 MiB | `elbear_ace_uno` |
| aceUno32Mb | `Elron:MIK32_Amur:aceUno32Mb` | 32 MiB | `elbear_ace_uno` |
| aceNano | `Elron:MIK32_Amur:aceNano` | 8 MiB | `elbear_ace_nano` |
| elsomik | `Elron:MIK32_Amur:elsomik` | 8 MiB | `elsomik` |
| start-mik32-v1 | `Elron:MIK32_Amur:start-mik32-v1` | 4 MiB | `start` |

- Все: `build.mcu=MIK32_Amur`, `f_cpu=32000000UL`, RAM 16 KiB.
- Флаги: `-march=rv32imc_zicsr_zifencei -mabi=ilp32 -mcmodel=medlow`,
  `-fno-exceptions -fno-rtti`, C++17; toolchain `riscv-none-elf-gcc 14.2.0-2`.
- Linker script для всех: `spifi_cpp.ld` (rom 0x80000000, ram 0x02000000
  LENGTH=16K, ENTRY `_start`).
- Выход: Intel HEX (`riscv-none-elf-objcopy -O ihex`), compile-only на первом
  этапе.
- Скорость для будущего загрузчика: 230400, у `start-mik32-v1` — 120000.
- Лицензия BSP: корневого LICENSE нет; Elron HAL/shared/libs/crt0.S/variants
  без заголовков лицензии. Пользователь 2027-01-02 явно разрешил публиковать
  производные паки Rudiron/MIK32 и взял лицензионный риск на себя; сохраняем
  уведомления/исходные ссылки в документации пака.

## Реализовано: native GCC core packs

### Что собирается

`scripts/clang-packs/build-native-core.mjs` (адаптация MIT-харвестера
arduino-compiler-wasm, `pack-format.mjs` оттуда же) запускает настоящий
`arduino-cli compile` canary-скетча и упаковывает:

- `plan.json`: `flagsHash`, `abiFlags`, `defines`, `includes`, `directObjects`,
  `libraries`, `artifacts.libs`, `artifacts.script`, `linkerScript`,
  `steps[]` (`clang` → `ld.lld` → `llvm-objcopy`-описание);
- `meta.json`: provenance, `counts`, `sourceHashes`, sha256 каждого файла;
- `include/**`: заголовки ядра/варианта + GCC sysroot (C и C++ заголовки, в
  т.ч. без расширения); `obj/**`: детерминированный `core.a`, его члены и все
  скомпилированные core-объекты; `link/**`: link-script, runtime-архивы GCC и
  crt-объекты.

`flagsHash = sha256(canonicalJSON({flags: plan.abiFlags, defines: plan.defines}))`;
рантайм (`getPack`) пересчитывает его и проверяет `meta.files` до монтирования.

Запуск (после `core install`, локально или в CI):

```
node scripts/clang-packs/build-native-core.mjs --family mik32 --all-boards --core 0.5.4 --out dist/packs
node scripts/clang-packs/build-native-core.mjs --family rudiron --board rudiron --core 2.5.0 --out dist/packs
node scripts/clang-packs/verify-native-packs.mjs dist/packs --manifest dist/packs/native-packs.manifest.json
```

Workflows: `.github/workflows/clang-packs-native-mik32-pack.yml` (artifact
`clang-native-mik32-packs`, все 6 плат) и
`clang-packs-native-rudiron-pack.yml` (artifact `clang-native-rudiron-pack`).

**Pinned indices.** Живой `elron.tech/files/package_elbear_beta_index.json` на
2027-01-02 снова отдаёт только 0.5.3 (0.5.4 из него исчез), поэтому оба
workflow используют снимки `scripts/clang-packs/indices/elron-0.5.4.json` и
`rudiron-2.5.0.json`, раздаваемые arduino-cli с localhost. URL внутри
снимков — те же `files.elron.tech` / GitFlic raw-ссылки, что и в успешных
probe-запусках.

### MIK32 (все 6 плат)

- `family: mik32`, `target: riscv32-unknown-elf`, toolchain `riscv-none-elf-gcc
  14.2.0-2`. `abiFlags`: `-std=gnu++17 -fno-exceptions -fno-rtti
  -fno-use-cxa-atexit -fno-threadsafe-statics -march=rv32imc_zicsr_zifencei
  -mabi=ilp32 -mcmodel=medlow -fsigned-char -ffunction-sections -Os`.
  `defines`: `-DMCU_MIK32_Amur -DF_CPU=32000000UL -DARDUINO=10607
  -DARDUINO_<board> -DARDUINO_ARCH_MIK32_AMUR -DMIK32V2 -D__ARDUINO_ARC__
  -D__CPU_ARC__`.
- Из native-строки компилятора для clang выброшен только GCC-only
  `-fabi-version=0`. Добавлены `--target=riscv32-unknown-elf`,
  `-fgnuc-version=14.2.0` (иначе clang притворяется GCC 4.2.1, а `Arduino.h`
  требует ≥ 6.3 и `itoa.h` выбирает не ту сигнатуру `utoa`).
- Ссылка: `ld.lld --gc-sections --unresolved-symbols=report-all
  --script=/link/spifi_cpp.ld -o /build/app.elf --start-group {{OBJS}}
  --whole-archive /obj/core.a --no-whole-archive {{LIBS}} --end-group`.
  `directObjects = [{{SKETCH_OBJ}}, /obj/variant.c.o]`; `artifacts.libs =
  libc.a, libgcc.a, libstdc++.a, libm.a, libgloss.a` (точные multilib-пути
  `rv32im/ilp32` взяты из GCC map-файла); `core.a` идёт под `--whole-archive`,
  как в native-рецепте.
- **LLD-трансформ `spifi_cpp.ld`** (pack-local копия, оригинал BSP не
  меняется; `meta.linkerScriptTransform` это фиксирует):
  - `(READONLY)` удалён (ld.lld не знает этот GNU-ld атрибут секции);
  - NOBITS `.tdata/.tbss/.sbss/.bss` получают `AT(ADDR(.name))`: GNU ld
    допускает перекрытие их flash-LMA с `AT()`-адресом `.ram_text`, lld — нет;
    их VMA не меняется;
  - `.heap`/`.stack` помечены `(NOLOAD)` иначе lld выводит их как PROGBITS и
    тянет нули в образ (в GNU ELF это SHT_NOBITS).
- Упаковка в браузере: `elf-package.js → packageELF(elf, 'mik32')` вызывает
  `flashSections` с **ограниченными окнами** (`ram 0x02000000 + 0x4000`,
  `flash 0x80000000 + 256M`: у MIK32 flash-адрес ВЫШЕ RAM, старый тест
  `addr >= ramBase` ошибочно считал `.text` RAM-секцией) и делает
  Intel HEX (`kind: 'hex'`, ext. linear address `0x8000`). Runtime-ветка:
  `cfg.family: 'mik32'`, `cfg.mode: 'generic-mik32'` → `planBuild`.
- Проверено локально через WASI-хост с реальным `clang.wasm` 22.1.4 + ld.lld
  для всех 6 плат: compile → link → HEX (`0x80000000…0x80001E3F` для
  aceUno8Mb), символы `_start`, `__TEXT_END__=0x80001788`,
  `__DATA_IMAGE_END__=0x80001928`, `__RAM_TEXT_IMAGE_START__=0x80001930`
  согласованы с LMA секций.
  `flagsHash`: aceUno8Mb `c5e494ca…29c93de`, aceUno16Mb `67b63644…11dd8`,
  aceUno32Mb `75156fa9…ee8359`, aceNano `7097cbf1…e8d0dea`, elsomik
  `1895d81a…b2c583d`, start-mik32-v1 `780dbd3b…941806b1b`.

### Rudiron (`Rudiron:MDR32F9Qx:rudiron`, 2.5.0)

- `family: rudiron`, `target: thumbv7m-none-eabi`, toolchain
  `arm-none-eabi-gcc 10.3-2021.10` (newlib-nano). `abiFlags`: `-mcpu=cortex-m3
  -mthumb -fdata-sections -ffunction-sections -std=c++11 -fno-exceptions
  -fno-threadsafe-statics -Og`. Defines из рецепта: `-DUSE_MDR32F9Qx
  -D__STARTUP_CLEAR_BSS -D_start=main -DF_CPU=80000000L -DARDUINO=10607
  -DARDUINO_Rudiron_Buterbrod_R10_20MHz -DARDUINO_ARCH_MDR32F9Qx`.
- Для clang выброшены GCC-only no-op флаги `-mapcs-frame`, `-mthumb-interwork`;
  добавлены `--target=thumbv7m-none-eabi`, `-fgnuc-version=10.3.1`.
- **ABI-совместимость с GCC-объектами.** ARM GCC 10.3 (newlib) определяет
  `uint32_t`/`int32_t` как `unsigned long`/`long int` и `int_fast16_t` как
  `int`; clang.wasm преопределяет `__UINT32_TYPE__` как `unsigned int`. Из-за
  этого `Rudiron::CLK::delay_millis(uint32_t)` из GCC-ядра получал другой
  mangled-символ, чем вызов из clang-скетча (undefined symbol). В
  `plan.defines` добавлены только реально различающиеся predefined-макросы
  типов (сравнение `gcc -dM -E` и clang): `__INT32_TYPE__`,
  `__UINT32_TYPE__`, `__INT_LEAST32_TYPE__`, `__UINT_LEAST32_TYPE__`,
  `__INT_FAST8_TYPE__`, `__INT_FAST16_TYPE__`, `__UINT_FAST8_TYPE__`,
  `__UINT_FAST16_TYPE__`, `__WINT_TYPE__`, `__SIG_ATOMIC_TYPE__`,
  `__CHAR32_TYPE__`, `__INT32_C`, `__UINT32_C`. Они входят в `plan.defines`
  и `flagsHash`; `plan.abiCompat` документирует override'ы.
- Ссылка: `ld.lld -m armelf --gc-sections --unresolved-symbols=report-all
  --script=/link/MDR32F9Qx.ld -o /build/app.elf --start-group {{OBJS}}
  --whole-archive /obj/core.a --no-whole-archive {{LIBS}} --end-group`.
  `directObjects`: `crti.o crtbegin.o crt0.o {{SKETCH_OBJ}} <7 variant-объектов>`
  (порядок как в `gcc -###`); `artifacts.libs`: `libc_nano.a
  libstdc++_nano.a libgcc.a libnosys.a libm.a crtend.o crtn.o` (последние два —
  в хвост, как у gcc). Всё взято из map/gcc, не придумано. LLD выдаёт только
  warning'и «ignoring memory region assignment for non-allocatable section
  '.heap'/.stack_dummy'» (не фатально).
- Упаковка: `packageELF(elf, 'rudiron')` → `flashSections` c `ram 0x20000000 +
  0x8000`, `flash 0x08000000 + 0x20000` → `binaryImage` (`kind: 'bin'`,
  `baseAddress: 0x08000000`). Runtime-ветка: `cfg.family: 'rudiron'`,
  `cfg.mode: 'generic-rudiron'` → `planBuild`.
- Проверено локально: compile (warnings только от GCC-специфичных
  `__attribute__((optimize))` и пр.) → link → BIN 6808 байт; первые слова
  `SP=0x20008000`, `Reset=0x08000e41` (Thumb bit), entry point ELF
  `0x08000e41`. `flagsHash` с ABI-override'ами:
  `bbb9c42dfd2281dd11b10e55fc38c8866a119f29c869db410f3c63604b3f6734`.

### Проверка (2027-01-02)

- GitHub Actions: `clang-packs-native-mik32-pack` run **53278693281** — success,
  artifact `clang-native-mik32-packs` id `18457718941` (29 336 070 B), 6 паков;
  `clang-packs-native-rudiron-pack` run **53278865307** — success, artifact
  `clang-native-rudiron-pack` id `18456834641` (3 323 853 B), 1 пак. Артефакты
  скачаны через GitHub API; локальный `verify-native-packs.mjs` подтвердил
  6/6 и 1/1, `flagsHash` совпал с локальными сборками (сжатый размер CI-паков
  отличается: 4 833 001 B aceUno8Mb, 3 269 391 B Rudiron — Linux-исходники
  без CRLF; ABI-хеши одинаковые).
- Node-харнесс с настоящим `clang.wasm` 22.1.4 + ld.lld поверх CI-паков:
  MIK32 aceUno8Mb → HEX 21308 B sha256
  `5b5ed4fd9a3971e86d9dc26a5e105b50a90ef15a8fa99696250de03e3bfd573b`;
  Rudiron → BIN 6808 B sha256
  `dab8cbd85c67c94db342c4e230d25502b606203647ab575603a9103b3f5a4e36`.
  Локальные Windows-паки дали те же HEX/BIN байт-в-байт.
- **Chrome**, `full-worker.js` (тот же путь, что у RP2040/STM32, `mode:
  generic-mik32`/`generic-rudiron`): оба билда `ok:true`, JS-packager
  `aceUno8Mb.hex` 21308 B sha256 `5b5ed4fd…` и `rudiron.bin` 6808 B sha256
  `dab8cbd8…`; `flagsHash` из `getPack` — `c5e494ca…` / `bbb9c42d…`.
  ELF CI-паков отличается от локального по debug-info (пути сборки runner'а):
  MIK32 44 588 B (CI) против 183 132 B (локально), Rudiron 843 672 B против
  866 608 B. Итоговые HEX/BIN при этом совпадают байт-в-байт.

### Ограничения / что осталось

- Паки — **compile-only core packs**: есть только ядро и вариант, без
  библиотечных паков (SPI/Wire/...), без прошивки/загрузки. Это тот же
  уровень, что RP2040/STM32 pilot.
- `index.js`/`toolchain.js` дескрипторы и каталожные URL не добавлены: паки
  публикуются GitHub Actions artifacts; интеграция в проект должна положить их
  в `vendor/compiler/clang/packs/` и передать `cfg` с `mode`/`family` выше.
- Каждый из 6 MIK32 паков пока самостоятельный (общие заголовки не вынесены в
  family-layer). Дублирование ~5.4 МБ/плата; дедуп — следующий шаг.
- Трансформ `spifi_cpp.ld` меняет флаги `.init_array` (READONLY снят → WA); на
  исполнение/раскладку это не влияет (секция всё равно в ROM-регионе), но в
  ELF это отличие от GNU-сборки.
- В `clang-cli` лог/`meta.cliArgs` попадает путь `--out` runner'а (это
  provenance, не план); `plan.json` host-путей не содержит.
