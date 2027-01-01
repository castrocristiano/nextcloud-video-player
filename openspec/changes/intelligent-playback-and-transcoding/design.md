# Design

## Context

O aplicativo `folder_video_player` já possui:
- Endpoint `StreamController::probe()` e `FfmpegService::probeLocalFile()` / `probeStreamHeader()`, atualmente extraindo apenas `duration`, `videoCodec` e `audioCodec` (primeira faixa), com cache distribuído (`folder_video_player_probe`) baseado em `rootId`, hash do caminho, tamanho e `mtime`.
- `FfmpegService::buildTranscodeCommand()` com otimização pontual de cópia de vídeo apenas quando `videoCodec === 'h264'` (`-c:v copy`), sempre reencodando áudio para `aac`.
- `TranscodeResourceService` controlando `ffmpeg_threads`, `max_concurrent_transcodes`, `ffmpeg_low_priority` (`nice`/`ionice`) e `transcode_cache_max_mb`.
- Streaming progressivo via MP4 fragmentado e proxy de Range (`LoopbackRangeProxy`).

Este design estende essa base para implementar detecção completa de mídia e capacidades do cliente, seleção automática da estratégia de menor custo, modos seletivos de FFmpeg, decodificação client-side opcional 100% offline, aceleração por hardware opcional, políticas administrativas e painel técnico no player.

## Goals / Non-Goals

**Goals:**
- Reduzir drasticamente uso de CPU no servidor/NAS priorizando `Direct Play`, `Remux` e transcodificação seletiva (`Audio-only` ou `Video-only`) antes de `Full transcoding`.
- Manter 100% de compatibilidade offline (CSP `default-src 'self'`) e operação estritamente somente-leitura sobre todas as pastas de mídia.
- Preservar isolamento de sessão por usuário, validação CSRF e defesa contra path traversal em todos os endpoints.
- Manter compatibilidade retroativa com configurações existentes de `ffmpeg_enabled`, `ffmpeg_path`, `ffprobe_path` e limites de recursos.

**Non-Goals:**
- Criar arquivos temporários ou índices dentro das pastas de mídia configuradas.
- Depender de CDNs externas para módulos WebAssembly ou decodificadores.
- Substituir o player HTML5 integrado por players externos.

## Decisions

### 1. Arquitetura de Metadados Estendidos no Backend (`FfmpegService` + `StreamController`)
- **Decisão**: Expandir `parseFfprobeJsonOutput()` em `FfmpegService` para retornar estrutura rica mantendo retrocompatibilidade das chaves existentes (`duration`, `videoCodec`, `audioCodec`, `canTranscode`), acrescentando:
  - `container` (`format.format_name`)
  - `bitrate` (`format.bit_rate`)
  - `videoStreams` (lista com `index`, `codec`, `profile`, `level`, `width`, `height`, `fps`, `pixFmt`)
  - `audioStreams` (lista com `index`, `codec`, `channels`, `channelLayout`, `language`, `title`, `sampleRate`)
  - `subtitleStreams` (lista com `index`, `codec`, `language`, `title`)
- **Cache**: Manter o namespace `folder_video_player_probe` em `ICacheFactory` com chave `probe_v2_{rootId}_{sha256(path)}_{size}_{mtime}` (versionada para evitar colisão com entradas antigas que não possuem os novos campos).

### 2. Modos Seletivos no FFmpeg e Aceleração por Hardware (`FfmpegService` + `StreamController`)
- **Decisão**: Introduzir enumeração explícita de modo de stream na rota `/api/v1/stream/{rootId}` (parâmetro `mode` validado contra whitelist: `auto`, `direct`, `remux`, `audio_only`, `video_only`, `full`, e `audioStreamIndex` opcional):
  - `remux`: `-c:v copy -c:a copy` (container de saída `mp4` fragmentado).
  - `audio_only`: `-c:v copy -c:a aac -b:a 128k -ac 2`.
  - `video_only`: `-c:v <video_encoder> -c:a copy`.
  - `full`: `-c:v <video_encoder> -c:a aac -b:a 128k -ac 2`.
- **Política Administrativa no Servidor**: O backend DEVE validar o `mode` solicitado contra as políticas salvas via `IConfig` (ex.: se `full` estiver desabilitado pelo admin, rejeitar com `403 Forbidden` ou recusar fallback não autorizado).
- **Aceleração por Hardware**: Novo helper `HardwareAccelerationService` (ou método dedicado em `FfmpegService`) com suporte configurável (`none`, `auto`, `qsv`, `vaapi`, `nvenc`, `amf`). Se o comando hardware falhar na inicialização ou no código de saída antes de emitir dados válidos, executar fallback transparente para `libx264` em software e registrar aviso via `Psr\Log\LoggerInterface`.

### 3. Detecção de Capacidades e Matriz de Estratégia no Frontend (`js/modules/capabilities.js` + `strategy.js`)
- **Decisão**: Criar módulo dedicado `js/modules/capabilities.js` (Vanilla JS, sem dependências externas) que consulta:
  1. `videoElement.canPlayType()` para MIME types de contêineres/codecs comuns (`video/mp4`, `video/webm`, `video/x-matroska`).
  2. `navigator.mediaCapabilities.decodingInfo()` (quando disponível) para validar suporte de decodificação de vídeo/áudio com precisão de perfil.
  3. `MediaSource.isTypeSupported()` e `AudioDecoder.isConfigSupported()` (`WebCodecs`, quando disponível).
- **Matriz de Decisão (`js/modules/strategy.js`)**: Dado `(mediaProbe, clientCapabilities, adminPolicies, userOverrideMode)`:
  1. Se `userOverrideMode !== 'auto'`, validar se é permitido por `adminPolicies` e compatível; caso contrário aplicar fallback seguro.
  2. Em modo `'auto'`, avaliar em ordem estrita de menor custo:
     `direct` → `remux` → `client_decode` → `audio_only` → `video_only` → `full`.

### 4. Decodificação Client-Side Opcional (100% Offline / CSP `default-src 'self'`)
- **Decisão**: Isolar a decodificação client-side em módulo opcional (`js/modules/client-decoder.js`) utilizando `WebCodecs` (`AudioDecoder`) / Web Audio API ou decoder WASM embarcado localmente em `js/vendor/` (sem CDN). Quando o navegador não suportar o codec de áudio nativamente mas suportar `WebCodecs`/WASM local e a política administrativa permitir, o player pode decodificar o áudio no cliente mantendo o stream de vídeo original sem transcodificação no servidor.
- **Fallback**: Se a inicialização client-side falhar ou o dispositivo não suportar, o player recai automaticamente para `audio_only` ou `full` (se permitidos).

### 5. Configurações Administrativas e UI do Player
- **Admin (`AdminSettings.php`, `SettingsController.php`, `templates/admin.php`, `js/admin.js`)**:
  - Chaves `IConfig`: `playback_auto_enabled`, `playback_allow_direct`, `playback_allow_remux`, `playback_allow_client_decode`, `playback_allow_audio_only`, `playback_allow_video_only`, `playback_allow_full`, `hw_accel_mode` (`none|auto|qsv|vaapi|nvenc|amf`).
  - Expor as políticas permitidas ao frontend no payload inicial de configuração (`PageController` / `SettingsController`).
- **Player UI (`templates/main.php`, `js/modules/player.js`, `js/main.js`, `css/style.css`)**:
  - Adicionar controle de **Modo de Reprodução** na barra/menu de configurações do player listando apenas modos permitidos e compatíveis.
  - Adicionar painel/modal discreto de **Informações Técnicas** exibindo contêiner, codecs de entrada e saída, resolução, faixa de áudio selecionada, modo ativo e tipo de processamento (hardware/software, cliente/servidor).

## Risks / Trade-offs

- **Compatibilidade de codecs em MP4 fragmentado no Remux**: Alguns codecs legados (ex.: `mpeg4`/Xvid ou áudio `pcm`/WMA) não são aceitos dentro de `fMP4` pelos navegadores mesmo com `-c:v copy`/`-c:a copy`. *Mitigação*: A matriz de estratégia só seleciona `remux` ou `video_only`/`audio_only` quando o codec copiado é compatível com `fMP4` no navegador; caso contrário, avança para o próximo modo compatível.
- **Aceleração por hardware em containers Docker/NAS**: Dispositivos como `/dev/dri/renderD128` podem não estar mapeados no container Nextcloud. *Mitigação*: Fallback automático para software (`libx264`) e registro em log sem quebrar a reprodução.
- **Custo de bundle WASM para decodificação client-side**: Incluir binários WASM grandes pode aumentar o tamanho do tarball do app. *Mitigação*: Utilizar preferencialmente `WebCodecs` nativo do navegador quando disponível e manter eventuais módulos auxiliares opcionais e enxutos.
