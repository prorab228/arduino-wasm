# arduino-wasm

Это личный форк (`prorab228/arduino-wasm`) проекта
[hfg-protolab/arduino-wasm](https://github.com/hfg-protolab/arduino-wasm)
на коммите `563b6bb`. Исходный код runtime остаётся под лицензией MIT (см. `LICENSE`).

## Пакеты этого форка

- `@prorab228/arduino-wasm` — корневой пакет: TypeScript-runtime, драйвер компилятора,
  загрузка pack’ов и пул worker’ов. Без предсобранных данных тулчейна.
- `@prorab228/arduino-wasm-pack-avr` — `packages/pack-avr`: Uno, Nano, Nano-old,
  Mega 2560, Leonardo.
- `@prorab228/arduino-wasm-pack-esp32` — `packages/pack-esp32`: ESP32 DevKit,
  ESP32-S3, ESP32-C3, ESP32-C6, Arduino Nano ESP32.
- `@prorab228/arduino-wasm-pack-esp8266` — `packages/pack-esp8266`: NodeMCU,
  WeMos D1 mini.

Pack-пакеты собраны из upstream-релиза `pack-2026.12.14` командой
`node scripts/split-pack.mjs <unpacked-pack-dir> --out packages`. В каждый входят только
файлы, достижимые из манифестов его плат. У каждого pack’а свои `index.json`,
`boards/`, `files/` и `licenses.json`; `packBaseUrl` указывает на этот каталог.
Данные pack’ов содержат предсобранные GCC/binutils и компоненты Arduino/ESP-IDF под их
собственными лицензиями (см. `licenses.json`). MIT относится к исходному коду runtime,
а не к этим сторонним бинарникам.

## Релизы

В релизных архивах только нужные для работы файлы, в формате, совместимом с npm;
туда не входят тесты, сборщик pack’ов, toolchains и docs. `v0.1.0` — полный набор:
`prorab228-arduino-wasm-0.1.0.tgz`, `...-pack-avr-0.1.0.tgz`,
`...-pack-esp8266-0.1.0.tgz`, а ESP32-архив разбит на части
`...-pack-esp32-0.1.0.tgz.part-aa` и `.part-ab`. В набор также входят
`SHA256SUMS.txt` и `release-manifest.json`.

`v0.1.0-editor` — облегчённый набор для блочного редактора: pack-avr без `nano-old`,
pack-esp32 только с `esp32dev`, `esp32-s3` и `esp32-c3`, pack-esp8266 целиком.
Во всех релизах на GitHub и GitVerse ESP32-архив разбит на две части
`.tgz.part-aa` и `.tgz.part-ab`: так удобнее скачивать, и каждый файл укладывается
в лимит GitVerse 100 МБ. На GitVerse из-за фильтра разрешённых расширений эти же
файлы называются `.tgz.part-aa.txt` и `.tgz.part-ab.txt`, а manifest —
`release-manifest.json.txt`. Перед распаковкой скачайте обе части в одну папку и склейте
их (пример для GitVerse и `v0.1.0-editor`; на GitHub имена без `.txt`, для `v0.1.0` — без
`-editor`):

```sh
cat prorab228-arduino-wasm-pack-esp32-0.1.0-editor.tgz.part-aa.txt \
    prorab228-arduino-wasm-pack-esp32-0.1.0-editor.tgz.part-ab.txt \
    > prorab228-arduino-wasm-pack-esp32-0.1.0-editor.tgz
```

В `cmd.exe` то же самое: `copy /b part-aa.txt + part-ab.txt full.tgz`. Затем распакуйте
полученный `prorab228-arduino-wasm-pack-esp32-0.1.0-editor.tgz` как обычный архив.

Компиляция Arduino-скетчей для AVR (Uno, Nano, Nano-old, Mega 2560, Leonardo), ESP32 с Arduino-ESP32 3.x (esp32, esp32-s3, esp32-c3, esp32-c6, Arduino Nano ESP32) и ESP8266 (NodeMCU, D1 mini) полностью в браузере — GCC и binutils скомпилированы в WebAssembly, сервер сборки не нужен. Результат побайтово совпадает с нативной сборкой PlatformIO с той же конфигурацией (AVR собирается без LTO).

Статус: фаза 1 (сборщик pack’ов) и фаза 2 (runtime) работают end-to-end в Node/Bun и headless Chrome для всех двенадцати плат (`uno`, `nano`, `nano-old`, `mega`, `leonardo`, `esp32dev`, `esp32-s3`, `esp32-c3`, `esp32-c6`, `nano-esp32`, `nodemcu`, `d1-mini`). Для плат ESP32 используется pioarduino 55.03.39 (Arduino-ESP32 3.3.9, ESP-IDF 5.5.4, GCC 14.2), для ESP8266 — espressif8266@4.2.1 (Arduino ESP8266 3.1.2, GCC 10.3). Сборщик pack’ов пропускает платы, для которых в `.build/toolchains/` нет WebAssembly-тулчейна.

## Как это работает

- **Тулчейн:** настоящие GCC/binutils из тулчейнов Arduino/PlatformIO (тех же версий), скомпилированные в WebAssembly через Emscripten (`toolchains/`). Только `cc1`/`cc1plus`, `as` и `ld`; драйвер написан на TypeScript, а командные строки взяты из вывода нативного драйвера с `-###` и хранятся в pack’е. AVR `ld` также эмулирует идентификаторы секций, которые использует LTO-плагин GCC (`.trampolines` для Mega упорядочиваются по ним; см. `toolchains/avr/binutils-2.26-lto-plugin-ids.patch`).
- **Pack’и** (`pack/`, формат в [docs/pack-format.md](docs/pack-format.md)): заранее собраны из нативной установки PlatformIO — предсобранное ядро и библиотеки (без debug-информации), архивы framework’ов, разбитые на content-addressed элементы с индексом символов (ESP32), бандл заголовков, предсобранный `Arduino.h` (ESP32) и постоянные flash-образы. Раздаются с любого статического хоста.
- **Runtime** (`src/`): `.ino` → `.cpp` точно как в PlatformIO, выбор библиотек как в цепочке LDF PlatformIO, `cc1plus` + `as` на каждую единицу трансляции (в Web Worker’е, с кэшем по TU), ленивая линковка (загружаются только те элементы архива, которые загрузит `ld`), `ld`, затем Intel HEX, образ приложения ESP32 (порт `elf2image` из esptool 5.3.0) или образ ESP8266 (порт `elf2bin.py`) и отчёт о размере как в PlatformIO.

## Использование

```ts
import { compileFirmware, prewarm } from "@prorab228/arduino-wasm";

const packBaseUrl = "https://static.example/arduino-wasm/2026.11.18-1/";

// необязательно: пока пользователь набирает код, скачать pack и скомпилировать инструменты
await prewarm("esp32dev", { packBaseUrl });

const res = await compileFirmware(
    { board: "esp32dev", files: [{ path: "Blink.ino", content: source }] },
    { packBaseUrl, onProgress: (p) => console.log(p.phase, p.loaded, p.total) },
);
if (res.ok) flash(res.files); // [{ name: "firmware.bin", address: 0x10000, data }, bootloader, partitions, boot_app0]
else show(res.errors);        // [{ file: "Blink.ino", line: 5, column: 3, message: "…" }]
```

Чтобы запускать в браузере вне главного потока, соберите `src/worker.ts` (например,
`bun build src/worker.ts --target browser`) и используйте:

```ts
import { createCompilerWorker } from "@prorab228/arduino-wasm/pool";
const compiler = createCompilerWorker("/worker.js");
const res = await compiler.compile(request, { packBaseUrl, onProgress });
```

Worker компилирует единицы трансляции многофайлового скетча параллельно в небольшом
пуле вложенных worker’ов (`poolSize`, по умолчанию `min(4, cores − 1)`).

Опции `compileFirmware`: `fetch` (свой fetch, например чтение с диска в тестах),
`cacheStorage` (хранить файлы pack’а в Cache Storage, по умолчанию включено там, где
доступно), `cache` (кэш объектных файлов по TU, по умолчанию включён), `usePch`
(по умолчанию включён), `executor` (запуск инструментов), `keepIntermediates`
(объекты/ELF в результате, для тестов).

Кэширование: файлы pack’а адресуются по содержимому (отдавайте `files/` с
`Cache-Control: immutable`), хранятся в Cache Storage (после первой компиляции
работают офлайн), инструменты компилируются через `WebAssembly.compileStreaming`
(Chrome кэширует машинный код), скомпилированные модули и распакованные заголовки
остаются в памяти, а объектники кэшируются по
`sha256(pack version, board, argv, sources)`.

Склеивающий код инструментов исполняется через `new Function` (он не должен
обнаруживать Node): странице с Content-Security-Policy нужен `'unsafe-eval'`
(либо `'wasm-unsafe-eval'` и CSP-совместимый загрузчик) для worker-скрипта.

## Библиотеки из реестра PlatformIO (`lib_deps`)

Положите `platformio.ini` рядом с файлами скетча; его `lib_deps` (`[env]` и первый
`[env:*]`) задают библиотеки из реестра PlatformIO, которые скачиваются, собираются и
линкуются в браузере точно так же, как сделал бы `pio run`:

```ts
const res = await compileFirmware(
    { board: "uno", files: [{ path: "main.ino", content: sketch }, { path: "platformio.ini", content: "[env]\nlib_deps = adafruit/Adafruit BME280 Library@^2.3.0\n" }] },
    { packBaseUrl, registryBase: "/firmware-libs/", onProgress: (p) => console.log(p.phase, p.label, p.loaded, p.total) },
);
if (res.problem) show(res.problem);            // { kind: "libNotFound" | "libVersion" | "libIncompatible" | "libUnsupported" | "registryUnreachable", … }
if (res.missingHeaders) suggest(res.missingHeaders); // [{ header, file, line, suggestions: [{ owner, name, version, description }] }]
```

- **Разрешение зависимостей** повторяет PlatformIO 6.2 (`pio pkg install` для окружения, затем собственный шаг установки LDF): спецификации owner/name с semver-требованиями, зависимости из манифестов (`dependencies` в library.json, `depends` в library.properties), библиотеки framework’а никогда не устанавливаются, версии и имена каталогов те же. Спецификации без owner’а — подсказки LDF, как в PlatformIO. Git/URL-спецификации не поддерживаются (`libUnsupported`).
- **Сборка** — порт библиотечных сборщиков PlatformIO (`piolib.py`): `build.flags/unflags/srcFilter/srcDir/includeDir/libArchive/libLDFMode/libCompatMode` из library.json, library.properties, раскладка `src`/`utility`; командные строки — из pack’а (`compile.*` без проектного `-I src`, `compileAsm` для `.S`/`.s`), include-пути — как в PlatformIO (SCons `PrependUnique` по графу зависимостей). Библиотеки AVR/ESP8266 становятся `lib<Name>.a`, pioarduino линкует их объекты по одному. Предсобранные библиотеки pack’а остаются быстрым путём: `lib_extra_dirs` идут раньше `.pio/libdeps` в порядке хранения PlatformIO, так что библиотека pack’а с тем же именем побеждает, если `lib_deps` не закрепляет другую версию.
- **Хостинг:** при заданном `registryBase` метаданные берутся из `${registryBase}api/v3/<path>?<query>` (проксирование `https://api.registry.platformio.org/v3/`), а пакеты — из `${registryBase}dl/<sha256>?url=<encodeURIComponent(download_url)>` (`.tar.gz`; sha256 проверяется и здесь). Без него реестр вызывается напрямую (Node; браузеры не могут следовать редиректу загрузки реестра, у которого дублируется CORS-заголовок).
- **Кэширование:** tarball’ы (по sha256), разрешённый lock (используется, когда реестр недоступен) и объекты библиотек (ключ: версия pack’а, плата, argv, sha256 пакетов) хранятся в Cache Storage.
- **Заголовки framework’а**, которых нет в бандле замыкания, по одному запрашиваются из `headerIndex` pack’а, когда компилятор сообщает об их отсутствии, после чего единица трансляции компилируется заново.
- Не поддерживаются: `extraScript` в library.json (Python на этапе сборки), предкомпилированные библиотеки (`precompiled=true`), флаги линкера в флагах библиотеки, `.asm`-исходники; режимы LDF `chain+`/`deep+` трактуются как `chain`/`deep` (без вычисления препроцессора).
- Корпус реестра (`CORPUS_REGISTRY_TOP=30 CORPUS_REGISTRY_EXAMPLES=2`, uno/esp32dev/esp32-c3/nodemcu, 184 случая): 119 побайтово совпали с `pio run`, 55 падают в обоих, 10 открытых: FastLED на uno (AVR wasm `cc1plus` падает, несовпадение сигнатуры `call_indirect`), FastLED ×2 на esp32dev (на 264 Б меньше flash), RadioLib ×2 на nodemcu (`chain+` приближён как `chain`), ArduinoJson ×2 и FastLED Animartrix на nodemcu (различие кодогенерации в 2 байта в TU скетча), SH110X/ST7796S на esp32dev (`pio run` сам падает на `checkprogsize`).
- Для диалога библиотек: `searchLibraries(registryBase, query, { platform })`, `parsePlatformioIni`, `setLibDeps`, `serializeLibDep`.

## Структура проекта: `include/` и `lib/`

Кроме скетча (`src/` или файлы без каталога), запрос может нести остальные каталоги
проекта PlatformIO, собираемые как в `pio run`:

- **`include/<…>.h`** (заголовки): в командной строке исходников проекта перед `src/` (`-Iinclude -Isrc`), только если каталог существует; LDF также следует за библиотеками, которые они включают. Библиотеки его не видят, как и в нативной сборке.
- **`lib/<name>/…`** (приватные библиотеки, любые файлы, включая `library.json` / `library.properties`): `PROJECT_LIB_DIR` из PlatformIO — хранилище библиотек, которое LDF просматривает раньше `lib_deps`; каждая библиотека собирается в браузере как библиотека из реестра (только собственный include-каталог, `lib_archive` как настроено). Всего не более 16 МБ.

## `build_flags`

`build_flags` из platformio.ini (`[env]` и первый `[env:*]`) применяются как в `pio run`:
к скетчу, к библиотекам `lib_deps`, **а также к ядру Arduino и библиотекам pack’а** —
например, `-DARDUINO_USB_MODE=1 -DARDUINO_USB_CDC_ON_BOOT=1` для платы ESP32-S3/C3,
у которой единственный USB-порт встроен в чип (Serial тогда — `HWCDCSerial` из ядра),
или `-DCORE_DEBUG_LEVEL=5`.

```ts
const ini = "[env:esp32-s3]\nbuild_flags =\n  -DARDUINO_USB_MODE=1\n  -DARDUINO_USB_CDC_ON_BOOT=1\n";
const res = await compileFirmware({ board: "esp32-s3", files: [{ path: "main.ino", content: sketch }, { path: "platformio.ini", content: ini }] }, { packBaseUrl });
res.stats.rebuilt; // { groups: ["FrameworkArduino"], units: 59, compiled: 59, cached: 0 }
```

- **Куда попадают флаги:** разделение как у SCons в PlatformIO — `-D`/`-U` (`-U` после каждого define), `-I` (относительно проекта), `-include`, `-std=…++…` только C++, другие `-std` только C, `-Wa,` — в `as`, `-Wp,` — в препроцессор, всё остальное — и в C, и в C++. Внутри командной строки компилятора они стоят там же, куда их ставит драйвер GCC (`src/flags.ts`: `%{I*} … %{D*&U*} %{i*} src … %{m*} %{g*} %{O*} %{W*} %{std*} %{f*}`, проектные после платовых, поэтому `-O2` перекрывает платовый `-Os`).
- **Ядро и библиотеки pack’а:** pack поставляет их предсобранными и rebuild-индекс (docs/pack-format.md): командную строку каждой единицы трансляции, исходник и макросы, от которых зависит её препроцессинг (`-dU`). Единица перекомпилируется в браузере, только если флаги могут на неё повлиять: все единицы при флагах кодогенерации (`-O`, `-f`, `-m`, `-std`, `-include`); при `-D`/`-U` только единицы, которые используют макрос (`-DMY_OPTION=3` не перекомпилирует ничего, `ARDUINO_USB_CDC_ON_BOOT` — большую часть ядра). Рассматриваются только библиотеки, которые использует скетч. Новые объекты заменяют объекты pack’а (тот же элемент архива, тот же порядок), скомпилированные объекты кэшируются в Cache Storage по набору флагов; первая компиляция ESP32 с флагами, меняющими ядро, собирает ≈60 единиц ядра (≈30–60 с в пуле из 4 worker’ов), последующие берутся из кэша. Без build_flags ничего не меняется (те же объекты, тот же PCH, побайтово тот же результат, что раньше).
- **Не применяются** (с предупреждением, где они названы): флаги линкера (`-Wl,`, `-l`, `-L`, `-T`, …), флаги, выбирающие другой multilib тулчейна (`-frtti`, `-mfix-esp32-psram-cache-issue`, `-march`, `-mabi`, `-mmcu`). При build_flags скетч компилируется без предсобранного `Arduino.h` (PCH сделан без них). Pack’и без rebuild-индекса (до 2026.12.14) применяют только `-D`/`-U` к скетчу и библиотекам lib_deps.

## Сборка pack’а

Нужны PlatformIO (`~/.platformio`, либо `PLATFORMIO_CORE_DIR` / `PLATFORMIO_PACKAGES_DIR` / `PIO`; разрешённые библиотеки в `PACK_LIBS`, по умолчанию `.build/pack-work/libs`) с платформами из `pack/config.json` и WebAssembly-тулчейны в `.build/toolchains/<toolchain>/{cc1plus,cc1,as,ld}.{js,wasm}` (собираются через `toolchains/*/Dockerfile`). Затем:

```sh
bun pack/build.ts                         # все платы с тулчейном → .build/packs/<packVersion>/
bun pack/build.ts --boards uno,nano,nano-old,mega,leonardo
```

В `pack/config.json` хранятся платы (PlatformIO platform@version, board, framework, toolchain, `noLto`, `pch`, `lazyLink`, `keepDebug`), разрешённые библиотеки (спецификации PlatformIO, сгруппированные как в образе AI Hub `/opt/pio-libs/<dir>`), отобранные дополнительные заголовки ESP-IDF (предложение — см. «Open decisions») и заголовки C/C++ из замыкания. Собирайте все платы семейства (AVR, ESP32, ESP8266) за один запуск: общий блоб заголовков вычисляется по платам этого запуска.

Пробная сборка идёт с флагами-маркерами (`build_flags = -DARDUINO_WASM_BUILD_FLAGS -I/arduino-wasm-build-flags`; неиспользуемый макрос и отсутствующий каталог не меняют объект): их место в каждой командной строке — это место, куда попадают build_flags проекта; оно записывается как `flagPos` и не попадает в шаблоны. Пересоберите pack с `--force-probe`, если пробные проекты уже прошли через сборщик: пробник ассемблера (`asmTemplates`) пересобирает проект инкрементально и оставляет его без части архивов.

Что делает сборщик для каждой платы: пробная сборка (`pio run -v`, по одной TU на заголовок библиотеки, чтобы скомпилировалась каждая библиотека), `-###` компиляции скетча, компиляции `.c` и линковки, отображение всех нативных путей на раскладку образа AI Hub (`/opt/pio/packages`, `/opt/pio-libs`, `/work/project`), `--strip-debug` каждого поставляемого архива и объекта, индекс символов и базовый блоб для ленивой линковки, rebuild-индекс для build_flags (строка каждой единицы ядра/библиотеки, макросы и заголовки из `-E -dU`, исходники), замыкание заголовков (`-M` каждого кандидата после `#include <Arduino.h>`), PCH (генерируется самим wasm `cc1plus` — `.gch` работает только с тем бинарником, что его записал), flash-образы и лимиты размера, а также `licenses.json` с предложением исходников для GPL-инструментов.

Arduino-ESP32 3.x (pioarduino) отличается от 2.x тремя вещами, которые обрабатывает сборщик: библиотеки линкуются как отдельные объекты (`lib_archive = no`, `LibraryEntry.objects`; библиотека framework’а, которая не линкуется в конфигурации платы по умолчанию, например Zigbee, исключается из pack’а); `pio run -v` падает после линковки при печати действия `elf2image` приложения (SCons `TypeError`), поэтому флаги образа приложения берутся из JSON платы по правилам pioarduino, а эталонные сборки запускаются без `-v`; инструменты Xtensa сохраняют `-mdynconfig=`/`--dynconfig=` (в wasm-сборке чип встроен). Приложение идёт в раздел `ota_0` (0x10000 на всех платах здесь).

Рабочие pack’и (и тестовые фикстуры, `scripts/generate-fixtures.sh`) собираются в образе PlatformIO в `pack/pio-image/`, где есть PlatformIO, платформы и разрешённые библиотеки по виртуальным путям pack’а, а также bun: строки `__FILE__` и debug-пути в ядре и библиотеках содержат пути сборочной машины, и в этом образе это `/opt/pio/…` и `/opt/pio-libs/…` вместо домашнего каталога разработчика.

```sh
docker build -t arduino-wasm-pio pack/pio-image
docker run --rm -u 0 -v "$PWD:/src" -v arduino-wasm-work:/src/.build/pack-work -w /src arduino-wasm-pio bun pack/build.ts
```

Образ был серверной сборкой прошивки AI Hub (`aihub-pio`), выведенной из работы после переноса компиляции в браузер; его версии платформ и `libraries.txt` должны совпадать с `pack/config.json`. Тесты, сравнивающие с `pio run` (`test/e2e.test.ts`, корпус), должны запускаться в том же окружении, что и сборка pack’а (те же пути в `__FILE__`), то есть в образе для рабочего pack’а.

### Раздача pack’а

Pack — это статические файлы. Отдавайте `files/*` с `immutable`, JSON-файлы с коротким кэшем, а `.wasm` — с `application/wasm`. Предсожмите через `bun pack/compress.ts <packDir>` (пишет `<file>.br`; `--br-only` также удаляет исходные копии) и настройте хост отправлять их с `Content-Encoding: br`. Чтобы передать pack в развёртывание, прикрепите его к релизу GitHub:

```sh
bun pack/compress.ts .build/packs/<packVersion> --br-only   # один раз на pack; Brotli q11 медленный и прожорливый по памяти
tar -czf pack.tar.gz -C .build/packs/<packVersion> .
gh release create pack-<packVersion> pack.tar.gz
```

(Фронтенд-образ AI Hub принимает checkout и этот релиз как контексты сборки Docker и сам раздаёт pack.)

## Тесты и бенчмарки

```sh
bun test src                     # юнит-тесты (ino, elf, hex, esp-image, esp8266-image, size, ar, resolve, ldf, driver, bundle)
bun test test/e2e.test.ts        # end-to-end против .build/packs/<version> (пропускается без pack)
bun test/browser/server.ts       # headless Chrome: compileFirmware в Web Worker, pack’и по HTTP (порт 8765)
bun run test:corpus              # проверочный корпус (ниже); --board uno,esp32dev --sketch Blink,lib/Adafruit* --slots 3 --list
```

End-to-end тест компилирует Blink, скетч SSD1306 и многофайловый скетч (`.ino` + `.cpp` + `.c` + `.h`) для `uno` (Blink также для `nano`/`nano-old`/`mega`/`leonardo`), Blink и WiFi/HTTP-скетч для `esp32dev`, `esp32-s3`, `esp32-c3`, `esp32-c6` и `nano-esp32`, Blink и WiFi/HTTP-скетч для `nodemcu`, Blink для `d1-mini`, и проверяет:

1. ELF против нативного `ld` по тем же stripped-файлам pack’а (полные архивы вместо лениво сокращённых) — побайтово, кроме того, что на ESP32 `ld` называет символы `crtbegin.o`/`crtend.o` по пути, который открыл (нативная линковка идёт из другого корня), поэтому там сравниваются stripped ELF и список символов;
2. против `pio run` (`test/reference-build.ts`, тот же platformio.ini, что в AI Hub, AVR без LTO): `.hex` идентичен; образ приложения ESP32 идентичен вне поля ELF-SHA-256 (0xb0), checksum и добавленного digest — кроме байтов внутри `.eh_frame`; `firmware.bin` ESP8266 идентичен, известный эффект `--strip-debug` на FDE отброшенных COMDAT-копий (spike/link/FINDINGS.md, pitfall 1);
3. диагностику (файл/строка/столбец в собственных файлах скетча, ошибки линкера) и `prewarm`.

Проверочный корпус (`test/corpus/`) запускает все примеры разрешённых библиотек и их зависимостей, встроенные примеры Arduino 01–04 (vendored; 09.USB Keyboard/Mouse на платах с нативным USB, т.е. `leonardo`) и примеры Arduino-ESP32 ESP32/WiFi/Preferences на каждой подходящей плате, примеры ядра ESP8266 esp8266/ESP8266WiFi/EEPROM/Servo/Ticker на платах ESP8266 (≈ 1490 случаев на 12 платах), плюс заведомо сломанные скетчи, и проверяет для каждого случая: побайтовое совпадение с нативным `ld` по тем же файлам pack’а; образ против `pio run` (ESP32 маскируется как выше; различия внутри `.eh_frame` записываются, любое другое различие — провал; скетч, раскрывающий `__FILE__`, сравнивается с pio-сборкой, которая отображает каталог проекта в `/work/project`); равенство отчёта о размере; для сломанных скетчей — те же ошибки, что у нативных gcc/ld. Скетчи, которые не компилируются нативно, пропускаются; скетчи, которые компилируются нативно, но включают отсутствующий в pack’е заголовок, попадают в список пробелов бандла заголовков. В pio-image запускайте платы ESP8266 в отдельном контейнере: espressif8266 переустанавливает пакет `tool-esptoolpy`, используемый pioarduino (`--board nodemcu,d1-mini` отдельно); собственная проверка esptool у pioarduino имеет таймаут 5 с, поэтому запускайте с `-e PYTHONDONTWRITEBYTECODE=` и сначала скомпилируйте penv (`/opt/pio/penv/bin/python -m compileall -q /opt/pio/penv/lib /opt/pio/packages/tool-esptoolpy`); эталонные сборки, которые всё ещё на ней спотыкаются, повторяются. Нативные сборки идут с `SOURCE_DATE_EPOCH` = датой версии pack’а (`pioEnv`): предсобранное ядро Arduino-ESP32 3.x встраивает `__DATE__`/`__TIME__`. Эталонные сборки идут в нескольких переиспользуемых проектах PlatformIO на плату и кэшируются в `.build/corpus-ref/<packVersion>/` (первый запуск ≈ 40 мин, последующие — только wasm-часть); результаты — в `.build/corpus/results.json`.

## Устройство репозитория

- `toolchains/<arch>/` — Dockerfile’ы, собирающие WebAssembly-тулчейны
- `pack/` — сборщик pack’ов (`build.ts`, `probe.ts`, `config.json`)
- `src/` — библиотека runtime (безопасно для браузера; `compile.ts`, `driver.ts`, `ldf.ts`, `resolve.ts`, `cache.ts`, `worker.ts`, `pool.ts`, а также `ino`, `elf`, `hex`, `esp-image`, `size`, `ar`)
- `docs/pack-format.md` — формат pack’а
- `test/` — end-to-end тест, эталонные сборки, браузерный стенд
- `spike/` — эксперименты фазы 0 и выводы

## Лицензии

Код в этом репозитории — MIT (`LICENSE`). WebAssembly-сборки GCC и binutils — GPL; в `licenses.json` каждого pack’а перечислены точные upstream-исходники и патчи. Ядра Arduino (LGPL), ESP-IDF (Apache-2.0) и библиотеки сохраняют собственные лицензии, перечисленные для каждого pack’а.
