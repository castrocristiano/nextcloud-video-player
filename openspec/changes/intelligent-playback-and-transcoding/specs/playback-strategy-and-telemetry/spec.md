# playback-strategy-and-telemetry Specification

## Purpose

Seleciona automaticamente a estratégia de reprodução de menor custo computacional combinando metadados reais da mídia e capacidades do navegador do cliente, oferecendo seletor manual de modo e painel de informações técnicas no player.

## ADDED Requirements

### Requirement: Client media capability detection
The system SHALL detect the client browser's actual playback capabilities for containers, video codecs, and audio codecs using browser APIs (`HTMLMediaElement.canPlayType()`, `MediaCapabilities` API, Media Source Extensions, and WebCodecs when available) without making external network requests.

#### Scenario: Detecting H.264 video and AC-3 audio support in browser
- **GIVEN** um usuário autenticado abre um vídeo `.mkv` contendo vídeo `h264` e áudio `ac3` em um navegador que suporta `h264` via MSE/HTML5, mas não suporta `ac3` nativamente
- **WHEN** o player avalia as capacidades do navegador antes de iniciar a reprodução
- **THEN** o cliente identifica suporte ao codec de vídeo `h264` e incompatibilidade nativa para o contêiner `mkv` e para o codec de áudio `ac3`

#### Scenario: Fallback when advanced browser APIs are unavailable
- **GIVEN** o navegador do cliente não expõe `MediaCapabilities` ou `WebCodecs`
- **WHEN** o player executa a detecção de capacidades
- **THEN** o sistema utiliza `HTMLMediaElement.canPlayType()` como fallback seguro sem lançar exceções nem bloquear a reprodução

### Requirement: Automatic least-resource playback strategy selection
The system SHALL automatically select the least resource-intensive compatible playback strategy allowed by administrator policies, following the priority order: `Direct Play`, `Remux`, `Client-side decoding`, `Audio-only transcoding`, `Video-only transcoding`, and `Full transcoding`.

#### Scenario: Selecting Remux when codecs are compatible but container is not
- **GIVEN** um vídeo `.mkv` possui vídeo `h264` e áudio `aac` compatíveis com o navegador e a política administrativa permite `Remux`
- **WHEN** o player inicia a reprodução em modo automático
- **THEN** o sistema seleciona `Remux` (`-c:v copy -c:a copy` em MP4 fragmentado) em vez de transcodificar vídeo ou áudio

#### Scenario: Selecting Audio-only transcoding when only audio is incompatible
- **GIVEN** um vídeo `.mkv` possui vídeo `h264` compatível e áudio `dts` incompatível com o navegador, e a decodificação client-side não está habilitada ou disponível
- **WHEN** o player inicia a reprodução em modo automático
- **THEN** o sistema seleciona `Audio-only transcoding` preservando a trilha de vídeo original (`-c:v copy`) e convertendo apenas o áudio para `aac`

#### Scenario: Selecting Video-only transcoding when only video is incompatible
- **GIVEN** um vídeo possui vídeo `mpeg4`/`xvid` incompatível e áudio `mp3` ou `aac` compatível com o navegador e o contêiner de saída, e a política permite `Video-only transcoding`
- **WHEN** o player inicia a reprodução em modo automático
- **THEN** o sistema seleciona `Video-only transcoding` reencodando apenas o vídeo para `libx264` e copiando a faixa de áudio original (`-c:a copy`)

#### Scenario: Falling back to Full transcoding as last resort
- **GIVEN** tanto o vídeo quanto o áudio (ou o contêiner sem alternativa compatível) não são suportados pelo cliente e nenhuma estratégia mais leve está habilitada/compatível
- **WHEN** o player inicia a reprodução em modo automático
- **THEN** o sistema utiliza `Full transcoding` se permitido pelo administrador, ou exibe mensagem clara de incompatibilidade caso contrário

### Requirement: User-selectable playback mode in player
The system SHALL allow authenticated users to manually select a playback mode (`Automatic`, `Direct Play`, `Remux`, `Client-side decoding`, `Audio-only transcoding`, `Video-only transcoding`, `Full transcoding`) directly in the player UI, exposing only modes permitted by the administrator and compatible with the current media.

#### Scenario: Switching from Automatic to Audio-only or Remux manually
- **GIVEN** o usuário está reproduzindo um vídeo compatível e abre o menu de estratégia de reprodução no player
- **WHEN** o usuário seleciona manualmente um modo permitido (por exemplo, `Remux` ou `Audio-only transcoding`)
- **THEN** o player reinicia o fluxo a partir do instante atual utilizando a estratégia escolhida e preserva o progresso e as legendas ativas

#### Scenario: Hiding administrator-disabled modes from user selector
- **GIVEN** o administrador desabilitou `Full transcoding` e `Client-side decoding` nas configurações do aplicativo
- **WHEN** o usuário abre o seletor de modo de reprodução no player
- **THEN** essas opções não ficam disponíveis para seleção pelo usuário

### Requirement: Technical playback telemetry panel in player
The system SHALL provide an optional technical information panel/overlay inside the player displaying original container, original video/audio codecs, resolution, selected audio track, active playback mode, output codecs, processing location (server-side or client-side), and hardware or software transcoding status.

#### Scenario: Viewing playback telemetry during active stream
- **GIVEN** um vídeo está em reprodução no player em modo `Audio-only transcoding`
- **WHEN** o usuário abre o painel de informações técnicas de reprodução
- **THEN** o painel exibe de forma legível o contêiner original (ex.: `MKV`), codec de vídeo original e de saída (`H.264 — Cópia direta`), codec de áudio original e de saída (`DTS → AAC`), resolução (ex.: `1920 × 1080`), faixa de áudio selecionada e modo ativo (`Audio-only transcoding`)
