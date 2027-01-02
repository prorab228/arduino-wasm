# Rudiron и MIK32: заметки для следующего этапа Clang-WASM

Статус: **паки ещё не собраны, descriptor'ы не добавлены**; ниже — проверенные
данные для реализации.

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
