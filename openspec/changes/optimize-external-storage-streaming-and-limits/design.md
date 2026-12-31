# Design

## Context

Veja `proposal.md` para a motivação e o escopo geral. No estado atual da base de código:
- `StreamController::buildDirectStreamResponse()` abre `$file->fopen('r')` a cada requisição `Range` e delega para `MediaStreamService::streamRangeSlice()`, que não verifica `connection_aborted()`.
- `StreamController::buildTranscodedStreamResponse()` grava todos os bytes transcodificados em `sys_get_temp_dir()/ncvp_transcode_cache/*.part` com poda somente após conclusão (teto fixo de 2 GiB).
- `FfmpegService::buildTranscodeCommand()` não define `-threads` nem aplica prioridade reduzida (`nice`/`ionice`), e `pumpPipeTranscode()` (usado quando o stream não é `seekable`) não verifica `shouldAbort`.
- `StreamController::resolveProbePayload()` executa `probeLocalFile($file->getInternalPath())` como fallback quando `probeFromStreamHeader()` falha, e `player.js` dispara `probeVideoDuration()` em paralelo com `startSession()`/stream.
- `PlaybackSessionService::startSession()` com `maxConcurrent <= 1` troca o token da sessão existente, o que pode gerar `403`/`429` se o navegador ainda tentar requisições de stream ou retry antes da conclusão do `closeCurrentSession()`.

## Goals / Non-Goals

**Goals:**
- Reduzir drasticamente I/O em disco e uso de CPU durante streaming e transcodificação em *External Storage* (WebDAV/SFTP).
- Garantir cancelamento imediato de todos os loops de streaming (`LoopbackRangeProxy`, `pumpPipeTranscode`, `streamRangeSlice`).
- Expor controles administrativos granulares (threads FFmpeg, concorrência máxima de transcode/probe, teto de cache em disco ou desativação, prioridade reduzida).
- Eliminar condições de corrida `403`/`429` em seeks e fechamento do player.

**Non-Goals:**
- Substituir o driver WebDAV do Nextcloud (`SabreDAV`/`Icewind`) por cliente HTTP próprio.
- Introduzir aceleração por hardware (VAAPI/NVENC).

## Decisions

### 1. Limites de recursos e prioridade de processo no `FfmpegService`
- **Decisão**: Adicionar chaves em `IConfig` (`folder_video_player`): `ffmpeg_threads` (padrão `2`, `0` = automático), `max_concurrent_transcodes` (padrão `2`), `transcode_cache_max_mb` (padrão `512`, `0` = sem cache em disco), `ffmpeg_low_priority` (padrão `1`).
- **Execução**: Quando `ffmpeg_threads > 0`, incluir `['-threads', (string) $threads]` no comando FFmpeg. Quando `ffmpeg_low_priority === '1'`, envolver o comando com `nice -n 10` (e `ionice -c 3` se o binário existir no `PATH`, verificado via `is_executable`/helper).
- **Concorrência**: Controlar slots ativos de transcode/probe via `ICacheFactory` distribuído (`ncvp_resource_locks`) com TTL de segurança para evitar vazamento de slot em caso de crash fatal do worker PHP.
- **Alternativa considerada**: Usar `flock()` em arquivos locais em `/tmp`. Rejeitada porque ambientes multi-container ou com múltiplos workers podem se beneficiar do cache distribuído já usado para `ncvp_session_abort` (Redis/APCu).

### 2. Cancelamento uniforme em `pumpPipeTranscode` e `streamRangeSlice`
- **Decisão**:
  - Passar `shouldAbort` nas `$options` de `pumpPipeTranscode()` e verificá-lo periodicamente (a cada 0,5s, mesmo padrão de `LoopbackRangeProxy::shouldAbortLoopback`) além de `connection_aborted() !== 0`.
  - Em `MediaStreamService::streamRangeSlice()`, verificar `connection_aborted() !== 0` a cada iteração do loop de leitura/escrita e encerrar imediatamente.
- **Alternativa considerada**: Depender apenas de `ignore_user_abort(false)` e falha no `fwrite` do output. Rejeitada porque em PHP-FPM/Apache com buffering, o processo continua lendo do stream remoto/FFmpeg até preencher buffers intermediários.

### 3. Cache em disco opcional/limitado em `StreamController`
- **Decisão**: Ler `transcode_cache_max_mb` antes de abrir o arquivo `.part` em `createTranscodedCallbackResponse()`. Se `0`, fazer streaming puro em memória sem criar arquivo temporário em disco; se `> 0`, usar `maxBytes = $maxMb * 1024 * 1024` no `pruneTranscodeCache()`.

### 4. Redução de aberturas redundantes em `probe` e controle de miniaturas
- **Decisão**:
  - Em `StreamController::resolveProbePayload()`, somente chamar `probeLocalFile($internalPath)` se `$internalPath` for não vazio **e** `is_file($internalPath)` existir localmente (evitando tentar abrir caminhos virtuais/remotos de WebDAV como arquivo local).
  - No frontend (`player.js`), aguardar ou reutilizar metadados já em cache/progresso antes de disparar `probeVideoDuration()` e limpar `dom.videoElement.src = ""` + `dom.videoElement.load()` antes de chamar `closeCurrentSession()` no fechamento ou troca de vídeo, impedindo que o navegador dispare novas requisições `Range` com o token prestes a ser encerrado.
  - No catálogo (`catalog.js`), limitar o carregamento simultâneo de imagens de thumbnail via fila simples de concorrência (ex.: máximo 4 requisições ativas por vez) em vez de disparar todas as tags `<img>` de uma só vez.

## Risks / Trade-offs

- **[Risco] Desativar cache em disco (`transcode_cache_max_mb = 0`) aumenta re-transcodificação em revisitas** → Mitigação: manter padrão conservador de `512` MB (reduzido dos `2048` MB atuais) e documentar na UI de Admin que `0` prioriza economia de I/O em NAS.
- **[Risco] `nice`/`ionice` podem não estar disponíveis em containers Alpine/minimalistas** → Mitigação: detectar disponibilidade antes de prefixar o comando e degradar silenciosamente para execução direta de `ffmpeg`.
- **[Risco] Slot de concorrência preso em cache distribuído se o worker PHP sofrer `SIGKILL`** → Mitigação: usar TTL curto renovado durante o loop ou fallback seguro por expiração.
