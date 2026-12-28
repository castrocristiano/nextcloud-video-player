# Tasks

## 1. Limites de recursos e prioridade de processo no backend PHP

- [x] 1.1 Adicionar leitura de `ffmpeg_threads`, `max_concurrent_transcodes`, `transcode_cache_max_mb` e `ffmpeg_low_priority` em `FfmpegService` e `SettingsController`/`AdminSettings`, incluindo testes PHPUnit para valores padrão e limites válidos
- [x] 1.2 Incluir `-threads` e wrapper opcional `nice`/`ionice` em `FfmpegService::buildTranscodeCommand()` quando habilitado e disponível no host, verificando via PHPUnit em `MediaStreamAndFfmpegServiceTest`
- [x] 1.3 Implementar controle de concorrência de transcodificação/probe via `ICacheFactory` (`ncvp_resource_locks`) em `StreamController`/`FfmpegService`, retornando `429 Too Many Requests` ao exceder o limite e verificando com testes PHPUnit

## 2. Cancelamento imediato de streams e cache em disco configurável

- [x] 2.1 Propagar `shouldAbort` para `FfmpegService::pumpPipeTranscode()` e verificar `connection_aborted() !== 0` em `MediaStreamService::streamRangeSlice()`, validando encerramento antecipado em testes PHPUnit
- [x] 2.2 Atualizar `StreamController::createTranscodedCallbackResponse()` e `pruneTranscodeCache()` para respeitar `transcode_cache_max_mb` (inclusive `0` para streaming puro em memória sem gravar `.part` em disco), verificando via testes PHPUnit em `StreamControllerTest`

## 3. Otimização de leitura em External Storage / WebDAV

- [x] 3.1 Restringir `StreamController::resolveProbePayload()` para executar `probeLocalFile($internalPath)` apenas quando `$internalPath` for arquivo local existente (`is_file`), evitando download integral em WebDAV, e cobrir com teste PHPUnit
- [x] 3.2 Atualizar `js/modules/player.js` para evitar chamadas redundantes de `probeVideoDuration()` quando a duração já estiver disponível e limpar `videoElement.src` + `load()` antes de `closeCurrentSession()` no fechamento e na troca de vídeo, validando com testes Vitest

## 4. Controle de concorrência de miniaturas e transição atômica de sessão

- [x] 4.1 Implementar fila com limite de concorrência para carregamento de miniaturas em `js/modules/catalog.js` e verificar o limite de requisições simultâneas com testes Vitest
- [x] 4.2 Ajustar `js/modules/player.js` e `js/modules/session.js` para coordenar transição de `sessionToken` durante `switchToTranscodedStream` (seek/stall recovery) sem disparar `403`/`429` espúrios, cobrindo o fluxo com testes Vitest

## 5. Interface administrativa e verificação final de qualidade

- [x] 5.1 Expor os novos campos de limite de threads, concorrência, cache em disco e prioridade reduzida em `templates/admin.php` e `js/admin.js`, verificando persistência via `SettingsController`
- [x] 5.2 Executar `openspec validate --all --strict --no-interactive`, linters (`php -l`, PHPStan, ESLint) e suítes completas PHPUnit e Vitest confirmando cobertura e conformidade sem regressões
