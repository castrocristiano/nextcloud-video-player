# Tasks

## 1. Catálogos de tradução em Espanhol (`l10n/`)

- [x] 1.1 Criar `l10n/es.json` traduzindo todas as chaves de `l10n/pt_BR.json` para Espanhol (`es`) com `pluralForm` `nplurals=2; plural=(n != 1);` e validar a sintaxe JSON com `php -r 'json_decode(..., false, 512, JSON_THROW_ON_ERROR);'`
- [x] 1.2 Criar `l10n/es.js` registrando `OC.L10N.register("folder_video_player", ...)` com exatamente as mesmas chaves e traduções de `l10n/es.json`, e validar via ESLint (`npm run lint`)

## 2. Metadados da Nextcloud App Store (`appinfo/info.xml`)

- [x] 2.1 Adicionar entradas `lang="es"` para `<name>`, `<summary>` e `<description>` em `appinfo/info.xml` e validar contra o schema XSD oficial da Nextcloud App Store (`xmllint --noout --schema ... appinfo/info.xml`)

## 3. Testes automatizados e Quality Gate

- [x] 3.1 Adicionar teste unitário em `tests/Unit/AppInfo/ApplicationTest.php` (ou arquivo dedicado em `tests/Unit/`) verificando paridade exata de chaves, placeholders (`{...}`) e ausência de valores vazios entre `l10n/pt_BR.json`, `l10n/es.json` e `l10n/es.js`, e confirmar `vendor/bin/phpunit` aprovado
- [x] 3.2 Adicionar teste em `tests/js/` validando a tradução e interpolação com catálogo `es` carregado em `OC.L10N` e confirmar `npm run test:coverage` aprovado
- [x] 3.3 Executar a suíte completa (`openspec validate --all --strict --no-interactive`, `vendor/bin/phpstan analyse`, `vendor/bin/phpunit`, `npm run lint`, `npm run test:coverage` e `bash scripts/sonar-local.sh`) garantindo Quality Gate `PASSED`

## Workflow follow-up

- Após concluir e revisar a implementação, arquivar a mudança com `/openspec-archive-change` para sincronizar o delta de `internationalization` em `openspec/specs/internationalization/spec.md`.
