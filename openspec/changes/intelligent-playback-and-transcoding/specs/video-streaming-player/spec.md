# video-streaming-player Specification (Delta)

## MODIFIED Requirements

### Requirement: Optional in-memory FFmpeg transcoding for legacy formats
The system SHALL support optional real-time in-memory FFmpeg processing (when explicitly enabled by the administrator and available on the host) supporting selective modes (`remux`, `audio_only`, `video_only`, `full`) and optional hardware acceleration with automatic fallback to software encoding, preserving `ffprobe` metadata probing and timestamp seeking without writing temporary video files inside media folders.

#### Scenario: Fallback to transcoded stream when enabled
- **GIVEN** o administrador habilitou transcodificação via `ffmpeg` e o usuário abre um vídeo `.avi` não suportado nativamente pelo navegador
- **WHEN** o player detecta incompatibilidade nativa ou formato legado
- **THEN** o sistema consulta a duração do vídeo e inicia streaming MP4 fragmentado (H.264/AAC) em memória a partir do instante solicitado, mantendo a barra de *seek* funcional

#### Scenario: Unsupported format when transcoding is disabled or unavailable
- **GIVEN** a transcodificação via `ffmpeg` está desabilitada ou indisponível e o usuário abre um vídeo incompatível com o navegador
- **WHEN** a reprodução falha por erro de mídia/codec
- **THEN** o player exibe uma mensagem amigável e recuperável explicando a incompatibilidade de formato e permitindo voltar ao catálogo sem travar a interface

#### Scenario: Remuxing compatible streams without re-encoding
- **GIVEN** o administrador habilitou FFmpeg e o modo `Remux`, e o vídeo `.mkv` possui vídeo `h264` e áudio `aac` compatíveis com MP4 fragmentado
- **WHEN** o cliente solicita o stream no modo `remux`
- **THEN** o servidor executa o FFmpeg com `-c:v copy -c:a copy` gerando MP4 fragmentado em memória sem reencodar vídeo nem áudio

#### Scenario: Video-only transcoding with audio stream copy
- **GIVEN** o administrador habilitou FFmpeg e o modo `Video-only transcoding`, e o vídeo possui codec de vídeo incompatível com o navegador mas faixa de áudio compatível (como `aac` ou `mp3`)
- **WHEN** o cliente solicita o stream no modo `video_only`
- **THEN** o servidor reencoda apenas o vídeo (`libx264` ou encoder hardware configurado) e preserva o áudio original com `-c:a copy`

#### Scenario: Hardware acceleration fallback to software encoding
- **GIVEN** a aceleração por hardware (Quick Sync, VA-API, NVENC ou AMD) está habilitada nas configurações do administrador, mas o dispositivo ou driver falha ao inicializar durante a transcodificação
- **WHEN** o processo de transcodificação é iniciado
- **THEN** o sistema registra o aviso no log do Nextcloud e realiza fallback automático para transcodificação em software (`libx264`) sem interromper definitivamente a reprodução

## ADDED Requirements

### Requirement: Comprehensive FFprobe media inspection and distributed caching
The system SHALL inspect media files via `ffprobe` to extract container format, video codec, audio codecs, available audio tracks, subtitle tracks, resolution, frame rate, bitrate, codec profile/level, audio channel configuration, and duration, caching the result outside media folders and invalidating it whenever file size, modification time, or ETag changes.

#### Scenario: Inspecting multi-track MKV metadata and reusing cache
- **GIVEN** um arquivo `.mkv` possui duas faixas de áudio (`dts` 5.1 e `aac` 2.0), resolução `1920x1080` e uma faixa de legenda embutida
- **WHEN** o endpoint de inspeção `/api/v1/probe/{rootId}` é chamado pela primeira vez e novamente em seguida sem alteração do arquivo
- **THEN** a primeira chamada extrai e retorna os metadados estruturados completos e os armazena no cache distribuído usando chave vinculada a `rootId`, caminho, tamanho e `mtime`, e a segunda chamada responde a partir do cache sem reexecutar `ffprobe`

#### Scenario: Cache invalidation when source file changes
- **GIVEN** os metadados de um vídeo já estão armazenados no cache distribuído do aplicativo
- **WHEN** o arquivo de origem é substituído no armazenamento alterando seu tamanho ou `mtime`
- **WHEN** uma nova inspeção é solicitada
- **THEN** a chave de cache anterior não é reutilizada e o `ffprobe` analisa novamente o arquivo atualizado

### Requirement: Optional offline client-side audio decoding
The system SHALL support optional client-side decoding for unsupported audio codecs (such as AC-3, E-AC-3, or DTS) using locally bundled WebCodecs/WebAssembly decoders without external network requests, when enabled by the administrator and supported by the client device.

#### Scenario: Client-side decoding enabled for AC-3 audio in air-gapped Nextcloud
- **GIVEN** o administrador habilitou decodificação client-side e a instância Nextcloud opera sem acesso à internet
- **WHEN** o usuário reproduz um vídeo com vídeo `h264` compatível e áudio `ac3` em um navegador compatível
- **THEN** o player carrega o decodificador exclusivamente a partir do bundle local do aplicativo (sem violar CSP `default-src 'self'`) e reproduz o áudio localmente sem acionar transcodificação no servidor
