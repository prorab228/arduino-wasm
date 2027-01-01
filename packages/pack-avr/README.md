# @prorab228/arduino-wasm-pack-avr

Prebuilt **AVR** pack for the [@prorab228/arduino-wasm](https://github.com/prorab228/arduino-wasm) fork.

Boards: `uno`, `nano`, `nano-old`, `mega`, `leonardo`.

Pack version: `2026.12.14`. Extracted from the upstream release asset by
`scripts/split-pack.mjs`. The directory is a pack root: point `packBaseUrl` at it
(with a trailing slash) or serve it as static files. Data files are Brotli-compressed
(`files/<name>.br`); manifests use the canonical `files/<name>` URLs.

## License

The runtime source in the parent repository is MIT. This pack contains prebuilt
third-party toolchains, frameworks and libraries under GPL/LGPL/Apache/other terms.
See `licenses.json` for the exact component list and do not relicense the pack as MIT.
