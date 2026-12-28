# Proposal

## Why

A reprodução de vídeos armazenados em *External Storage* (especialmente WebDAV) tem provocado uso excessivo de I/O em disco, saturação de CPU durante transcodificação, persistência de atividade após o fechamento do player e respostas temporárias `403`/`429` na API de sessões, conforme relatado na issue #33. Esta mudança resolve os gargalos de streaming, controle de processos FFmpeg/FFprobe, limites de cache temporário e ciclo de vida de sessões para garantir operação estável e responsiva em servidores NAS e ambientes compartilhados.

## What Changes

- **Limites configuráveis de recursos para FFmpeg/FFprobe**: adicionar configurações administrativas para limitar threads de CPU por processo (`-threads`), número máximo de transcodificações/probes simultâneos e tamanho máximo do cache temporário em disco (`ncvp_transcode_cache`), além de opção para desativar cache em disco ou aplicar prioridade reduzida de CPU/I/O (`nice`/`ionice`) quando disponível no host.
- **Cancelamento imediato de processos e streams**: propagar o sinal de aborto (`shouldAbort`) e a verificação de desconexão do cliente (`connection_aborted()`) para o fallback de transcodificação via `pipe:0` (`FfmpegService::pumpPipeTranscode`) e para o streaming direto (`MediaStreamService::streamRangeSlice`), garantindo encerramento imediato de processos FFmpeg e fechamento de streams remotos ao fechar o player ou realizar seek.
- **Otimização de leitura em External Storage / WebDAV**: evitar aberturas redundantes de `$file->fopen('r')` (como `probeVideoDuration()` disparado em paralelo ao streaming), restringir leituras de cabeçalho e evitar fallbacks que disparam download integral de arquivos remotos durante `probe` ou geração concorrente de miniaturas no catálogo.
- **Controle de concorrência de miniaturas e transições de sessão**: limitar a concorrência de carregamento de thumbnails no catálogo e tornar atômica a transição de `sessionToken` durante `switchToTranscodedStream` e fechamento do player, evitando condições de corrida que geram `403 Forbidden` e `429 Too Many Requests`.

### Out of Scope (Non-Goals)

- Reescrever o driver WebDAV nativo do Nextcloud (SabreDAV/Icewind) ou implementar um cliente HTTP/WebDAV próprio fora das APIs `OCP\Files`.
- Adicionar transcodificação acelerada por hardware (VAAPI/NVENC/QSV) nesta mudança.
- Alterar o comportamento estritamente somente-leitura sobre as pastas de mídia configuradas.

## Capabilities

### New Capabilities

<!-- Nenhuma nova capacidade isolada; as evoluções pertencem às capacidades existentes abaixo. -->

### Modified Capabilities

- `video-streaming-player`: adicionar requisitos de limites configuráveis de CPU/concorrência/cache para transcodificação e probe, cancelamento imediato em todos os modos de streaming (`LoopbackRangeProxy`, `pipe:0` e streaming direto), redução de aberturas redundantes em External Storage e controle de concorrência de miniaturas.
- `session-and-persistence`: refinar o ciclo de vida e a transição de sessões durante *seek* e troca de modo de streaming para evitar falsos `403 Forbidden` e `429 Too Many Requests` e assegurar encerramento imediato de streams associados.

## Impact

- **Backend PHP**: `StreamController`, `MediaStreamService`, `FfmpegService`, `LoopbackRangeProxy`, `PlaybackSessionService`, `SettingsController`, `AdminSettings`, `templates/admin.php`.
- **Frontend JS**: `js/modules/player.js`, `js/modules/session.js`, `js/modules/catalog.js`, `js/admin.js`.
- **Testes**: `tests/Unit/Service/MediaStreamAndFfmpegServiceTest.php`, `tests/Unit/Controller/StreamControllerTest.php`, `tests/Unit/Service/PlaybackSessionServiceTest.php` e suíte Vitest (`tests/js/`).
- **Conformidade**: mantém operação 100% somente-leitura sobre as pastas de mídia, respeito às permissões nativas do Nextcloud e compatibilidade estrita com CSP (`default-src 'self'`).
