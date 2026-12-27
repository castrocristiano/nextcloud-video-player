# Tasks

## 1. Backend PHP

- [x] 1.1 Adicionar `.vob` e ocultar menus de DVD em `lib/Service/VideoCatalogService.php`, com testes em `tests/Unit/Service/VideoCatalogServiceTest.php`.
- [x] 1.2 Adicionar `FfmpegService::probeSeekableStreamDuration()` e usá-lo em `StreamController::resolveProbePayload()` quando a duração for zero, com testes unitários.

## 2. Frontend

- [x] 2.1 Adicionar `vob` a `TRANSCODE_EXTENSIONS` em `js/modules/player.js` e `js/main.js`, com teste em `tests/js/catalog_picker_player.test.js`.

## 3. Verificação

- [x] 3.1 Executar `openspec validate --all --strict --no-interactive`, `npm run lint`, `npm run test:coverage`, `vendor/bin/phpstan analyse` e `vendor/bin/phpunit`.
- [ ] 3.2 Validar a reprodução de um DVD real no Nextcloud.
