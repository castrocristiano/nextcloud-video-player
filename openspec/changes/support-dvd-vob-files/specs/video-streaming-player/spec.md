# Spec Delta

## MODIFIED Requirements

### Requirement: Optional in-memory FFmpeg transcoding for legacy formats
The system SHALL support optional real-time in-memory transcoding via `ffmpeg` (when explicitly enabled by the administrator and available on the host) to play legacy formats (such as `.avi`, `.rmvb`, `.wmv`, `.flv`, `.ts`, `.vob`, or incompatible `.mkv`) with duration probing and timestamp seeking without writing temporary video files inside media folders.

#### Scenario: Fallback to transcoded stream when enabled
- **GIVEN** o administrador habilitou transcodificação via `ffmpeg` e o usuário abre um vídeo `.avi` não suportado nativamente pelo navegador
- **WHEN** o player detecta incompatibilidade nativa ou formato legado
- **THEN** o sistema consulta a duração do vídeo e inicia streaming MP4 fragmentado (H.264/AAC) em memória a partir do instante solicitado, mantendo a barra de *seek* funcional

#### Scenario: Unsupported format when transcoding is disabled or unavailable
- **GIVEN** a transcodificação via `ffmpeg` está desabilitada ou indisponível e o usuário abre um vídeo incompatível com o navegador
- **WHEN** a reprodução falha por erro de mídia/codec
- **THEN** o player exibe uma mensagem amigável e recuperável explicando a incompatibilidade de formato e permitindo voltar ao catálogo sem travar a interface

#### Scenario: Probing duration of containers without duration in the header
- **GIVEN** a transcodificação está habilitada e o usuário abre um arquivo `.vob` ou `.mpg` cujo cabeçalho não informa a duração
- **WHEN** o player consulta a duração do vídeo
- **THEN** o sistema obtém a duração com acesso aleatório ao arquivo completo via proxy loopback, com tempo limite e sem gravar arquivos, mantendo a barra de *seek* funcional
