# Spec Delta — session-and-persistence

## ADDED Requirements

### Requirement: Strict per-user isolation of browser local cache and server state
The system MUST isolate all user-scoped state — including playback sessions, playback progress, user preferences, last accessed folder, "Continue watching" banner, browser `localStorage` cache keys, and server-side streaming/transcode caches — strictly per authenticated Nextcloud user (`user_id`), ensuring that switching accounts in the same browser or sharing global media folders never leaks, overwrites, or mixes state across users.

#### Scenario: Different users authenticated sequentially in the same browser
- **GIVEN** o usuário `alice` utilizou o player neste navegador, salvando preferências (`subtitleScale: 1.5`, última pasta `/Seriados`) e progresso local em `localStorage`
- **WHEN** `alice` encerra a sessão no Nextcloud e o usuário `bob` faz login no mesmo navegador abrindo o aplicativo
- **THEN** o frontend identifica o `userId` de `bob` desde a inicialização, utiliza chaves particionadas (`ncvp:prefs:bob` e `ncvp:progress:bob:...`) e não carrega preferências, última pasta ou progresso pertencentes a `alice`

#### Scenario: Multiple users watching the same global shared video concurrently
- **GIVEN** uma pasta global configurada contém o vídeo `/Filmes/Filme.avi` acessível tanto para `alice` quanto para `bob`
- **WHEN** `alice` assiste até `00:40:00` e `bob` abre o mesmo vídeo em sua própria conta
- **THEN** `alice` e `bob` mantêm registros distintos e independentes em `ncvp_playback_sessions`, `ncvp_playback_progress`, `ncvp_user_preferences`, `lastWatched` e caches particionados por usuário, sem que o progresso ou encerramento da sessão de `bob` afete `alice`

#### Scenario: Cross-user access or cache reuse attempt rejected
- **GIVEN** `alice` possui uma sessão de reprodução ativa, registros de progresso ou arquivos em cache de transcodificação
- **WHEN** `bob` envia requisição utilizando o token de sessão de `alice` ou tentando acessar um vídeo sem permissão nativa do Nextcloud
- **THEN** o servidor recusa a operação (`403 Forbidden` ou `404 Not Found`) antes de consultar qualquer cache ou stream e mantém os dados de `alice` intactos
