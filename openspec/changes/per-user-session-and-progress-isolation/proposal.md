# Proposal

## Why

Atualmente, embora as tabelas do banco de dados (`ncvp_playback_sessions`, `ncvp_playback_progress`, `ncvp_user_preferences` e `ncvp_folders`) já possuam coluna `user_id`, o isolamento completo por usuário ainda apresenta lacunas no cache local do navegador (`localStorage` de preferências sem prefixo de `userId` e inicialização tardia de `state.userId`) e nos caches de streaming/blocos no servidor (`ncvp_transcode_cache` e `ncvp_media_blocks`). Garantir que sessões, progressos, preferências, última pasta acessada e caches sejam estritamente isolados por usuário autenticado evita vazamento ou sobrescrita de estado quando múltiplos usuários utilizam a mesma instância Nextcloud ou o mesmo navegador.

## What Changes

- **Isolamento do cache local no navegador (`localStorage`)**: identificar o `userId` autenticado logo na inicialização da aplicação (via atributo seguro no container da página e metadados da API) e particionar as chaves de preferências (`ncvp:prefs:<userId>`) e progresso (`ncvp:progress:<userId>:<videoId>`) por usuário, ignorando ou removendo chaves legadas não particionadas.
- **Isolamento estrito de sessões, progressos e preferências no servidor**: reforçar a validação e o escopo por `userId` em todos os endpoints e serviços (`PlaybackSessionService`, `ProgressService`, `PreferenceService`, `ConfigController`, `CatalogController` e `StreamController`), garantindo que cada usuário possua apenas sua própria sessão ativa, seu próprio progresso, sua própria última pasta e seu próprio banner de *Continuar assistindo*.
- **Particionamento por usuário nos caches de streaming**: incluir o identificador do usuário (`userId`) nas chaves de cache de blocos (`ncvp_media_blocks`) e de trechos transcodificados em disco (`ncvp_transcode_cache`), após a validação obrigatória de autenticação e permissão Nextcloud.
- **Cobertura de testes multiusuário**: adicionar testes unitários em PHPUnit e Vitest simulando dois usuários distintos (`alice` e `bob`) compartilhando pastas globais ou o mesmo navegador, comprovando isolamento total de sessões, progressos, preferências e caches.

### Fora de escopo (Non-goals)

- Compartilhamento de histórico, listas de reprodução ou progresso entre usuários diferentes.
- Alteração de permissões nativas de arquivos no Nextcloud ou criação/escrita de arquivos nas pastas de mídia (mantém-se a garantia estrita somente-leitura e operação 100% offline/CSP).

## Capabilities

### New Capabilities

_(Nenhuma nova capability top-level; os requisitos estendem a capability existente de sessão e persistência.)_

### Modified Capabilities

- `session-and-persistence`: exigir isolamento estrito por usuário autenticado para sessões de reprodução, progressos, preferências, última localização, cache local no navegador (`localStorage`) e caches de streaming/blocos no servidor.

## Impact

- **Backend PHP**: `lib/Controller/PageController.php`, `templates/main.php`, `lib/Controller/StreamController.php`, `lib/Service/FfmpegService.php` e testes em `tests/Unit/`.
- **Frontend JS**: `js/modules/state.js`, `js/main.js` e testes em `tests/js/`.
- **Banco de Dados**: não requer novas tabelas ou migrações (as tabelas `ncvp_*` já possuem `user_id`).
