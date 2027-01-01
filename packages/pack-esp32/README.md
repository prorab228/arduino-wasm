# @prorab228/arduino-wasm-pack-esp32

Prebuilt **ESP32** pack for the [@prorab228/arduino-wasm](https://github.com/prorab228/arduino-wasm) fork.

Boards: `esp32dev`, `esp32-s3`, `esp32-c3`, `esp32-c6`, `nano-esp32`.

Pack version: `2026.12.14`. Extracted from the upstream release asset by
`scripts/split-pack.mjs`. The directory is a pack root: point `packBaseUrl` at it
(with a trailing slash) or serve it as static files. Data files are Brotli-compressed
(`files/<name>.br`); manifests use the canonical `files/<name>` URLs.

## License

The runtime source in the parent repository is MIT. This pack contains prebuilt
third-party toolchains, frameworks and libraries under GPL/LGPL/Apache/other terms.
See `licenses.json` for the exact component list and do not relicense the pack as MIT.
