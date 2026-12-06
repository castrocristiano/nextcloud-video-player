# Tasks

## 1. Backend PHP — Isolamento de Sessão, Cache e Template

- [x] 1.1 Expor o `userId` autenticado no template principal (`lib/Controller/PageController.php` e `templates/main.php` via `data-user-id` em `#ncvp-app`)
- [x] 1.2 Particionar por `$userId` a chave de cache de blocos (`ncvp_media_blocks`) e de trechos transcodificados (`ncvp_transcode_cache`) em `lib/Controller/StreamController.php` após a validação de autenticação/sessão
- [x] 1.3 Verificar isolamento por `user_id` em `PlaybackSessionService`, `ProgressService`, `PreferenceService` e `FolderConfigService`

## 2. Frontend JS — Particionamento de `localStorage` por Usuário

- [x] 2.1 Atualizar `js/modules/state.js` e `js/main.js` para ler `data-user-id` no boot e particionar preferências (`ncvp:prefs:<userId>`) e progresso (`ncvp:progress:<userId>:<videoId>`) em `localStorage`
- [x] 2.2 Garantir que preferências e progressos legados sem prefixo de `userId` não sejam reutilizados entre usuários diferentes no mesmo navegador

## 3. Testes Automatizados e Qualidade

- [x] 3.1 Adicionar testes PHPUnit cobrindo isolamento multiusuário (`alice` vs `bob`) para sessões, progresso, preferências, `lastWatched` e chave de cache de streaming
- [x] 3.2 Adicionar testes Vitest cobrindo isolamento de `localStorage` ao alternar `userId` no mesmo navegador
- [x] 3.3 Executar `openspec validate --all --strict --no-interactive`, `vendor/bin/phpstan analyse`, `vendor/bin/phpunit`, `npm run lint` e `npm run test:coverage` com zero erros
