# video-streaming-player Specification

## Purpose

Entrega streaming progressivo via HTTP Range, transcodificação opcional em memória para formatos legados e uma interface de player HTML5 completa e 100% offline integrada ao Nextcloud.

## Requirements

### Requirement: Authenticated HTTP Range video streaming
The system SHALL stream video files belonging to configured accessible folders to authenticated Nextcloud users with an authorized playback session, providing full HTTP `Range` (`206 Partial Content`) support without holding the PHP session lock during transfer.

#### Scenario: Seeking inside a browser-compatible MP4 video
- **GIVEN** o usuário autenticado iniciou uma sessão de reprodução para um arquivo `.mp4` dentro de uma pasta configurada
- **WHEN** o player envia uma requisição com cabeçalho `Range: bytes=1048576-2097151` ao saltar na barra de progresso
- **THEN** o servidor valida a sessão, libera o lock da sessão PHP e responde com status `206 Partial Content`, cabeçalhos `Content-Range`, `Accept-Ranges: bytes` e `Content-Length` exatos, entregando apenas o intervalo solicitado

#### Scenario: Unauthenticated, unauthorized, or revoked session streaming attempt
- **GIVEN** uma requisição tenta acessar o endpoint de streaming sem sessão autenticada válida no Nextcloud, com sessão de reprodução revogada/expirada ou apontando para um arquivo fora das pastas configuradas
- **WHEN** o servidor processa a requisição
- **THEN** o acesso é recusado (`401 Unauthorized` ou `403 Forbidden`) e nenhum byte do arquivo é transmitido

### Requirement: Optional in-memory FFmpeg transcoding for legacy formats
The system SHALL support optional real-time in-memory transcoding via `ffmpeg` (when explicitly enabled by the administrator and available on the host) to play legacy formats (such as `.avi`, `.rmvb`, `.wmv`, `.flv`, `.ts`, or incompatible `.mkv`) with duration probing and timestamp seeking without writing temporary video files inside media folders.

#### Scenario: Fallback to transcoded stream when enabled
- **GIVEN** o administrador habilitou transcodificação via `ffmpeg` e o usuário abre um vídeo `.avi` não suportado nativamente pelo navegador
- **WHEN** o player detecta incompatibilidade nativa ou formato legado
- **THEN** o sistema consulta a duração do vídeo e inicia streaming MP4 fragmentado (H.264/AAC) em memória a partir do instante solicitado, mantendo a barra de *seek* funcional

#### Scenario: Unsupported format when transcoding is disabled or unavailable
- **GIVEN** a transcodificação via `ffmpeg` está desabilitada ou indisponível e o usuário abre um vídeo incompatível com o navegador
- **WHEN** a reprodução falha por erro de mídia/codec
- **THEN** o player exibe uma mensagem amigável e recuperável explicando a incompatibilidade de formato e permitindo voltar ao catálogo sem travar a interface

### Requirement: YouTube-style fullscreen player and playback controls
The system SHALL provide a responsive HTML5 video player integrated with Nextcloud light/dark themes featuring play/pause, seek bar with current/total time, skip ±10s, volume/mute, playback speed (`0.5x` to `2.0x`), keyboard/TV shortcuts, and YouTube-style fullscreen mode where controls auto-hide after inactivity.

#### Scenario: Fullscreen mode auto-hides controls on inactivity
- **GIVEN** um vídeo está em reprodução em modo tela cheia
- **WHEN** o usuário permanece sem mover o mouse ou interagir por 2,5 segundos
- **THEN** o vídeo ocupa toda a área útil (`100vw × 100vh`) e a barra de controles oculta-se suavemente, reaparecendo imediatamente ao mover o ponteiro ou pressionar uma tecla de controle

#### Scenario: Adjusting playback speed and keyboard shortcuts
- **GIVEN** um vídeo está aberto no player
- **WHEN** o usuário altera a velocidade para `1.5x` e pressiona `Espaço` (ou `K`), `←`/`→`, `M` e `F`
- **THEN** a velocidade de áudio e vídeo é aplicada e persistida na tabela de preferências do usuário, e os atalhos controlam respectivamente reproduzir/pausar, retroceder/avançar 10s, silenciar e alternar tela cheia

### Requirement: Local subtitles and audio track selection
The system SHALL detect compatible local subtitle files (`.vtt` and `.srt`) stored in the same folder with matching base filename, convert `.srt` to WebVTT in memory without modifying files, and expose both subtitle selection and browser-supported audio track selection in the player controls.

#### Scenario: Loading matching SRT and VTT local subtitles
- **GIVEN** um vídeo `Episodio01.mp4` possui na mesma pasta os arquivos `Episodio01.pt-BR.srt` e `Episodio01.en.vtt`
- **WHEN** o usuário abre `Episodio01.mp4` no player
- **THEN** ambas as faixas aparecem no seletor de legendas com rótulos legíveis (`pt-BR`, `en`), podendo ser ativadas, alternadas ou desativadas sem criar arquivos `.vtt` no armazenamento do usuário

#### Scenario: Audio track selector fallback
- **GIVEN** um vídeo possui apenas uma faixa de áudio ou o navegador do cliente não expõe `audioTracks`
- **WHEN** o vídeo é carregado no player
- **THEN** o controle de faixas de áudio exibe o estado padrão sem quebrar a reprodução

### Requirement: Server-persisted playback progress resume and autoplay next video
The system SHALL persist per-user playback progress in the application's database table via playback session heartbeats outside the media folders, indicate partial progress in the catalog, resume playback across devices with a restart option, reset progress once a video exceeds 95% completion, and offer manual and automatic next-video transition with a cancellable countdown.

#### Scenario: Resuming a partially watched video across devices
- **GIVEN** o usuário assistiu 15 minutos de um vídeo de 40 minutos e fechou o player
- **WHEN** o usuário retorna ao catálogo (no mesmo dispositivo ou em outro autenticado na mesma conta Nextcloud) e abre novamente o mesmo vídeo
- **THEN** o cartão do catálogo exibe barra de progresso parcial e o player retoma a reprodução a partir do ponto salvo na tabela do servidor exibindo um aviso discreto com botão para reiniciar do início

#### Scenario: Autoplay next video with cancellable countdown
- **GIVEN** a opção "Próximo vídeo automático" está ativada e existe um vídeo seguinte na mesma pasta
- **WHEN** o vídeo atual termina
- **THEN** o progresso do vídeo concluído é marcado como finalizado na tabela do servidor, a sessão atual é encerrada, o player exibe uma contagem regressiva de 5 segundos com ações "Reproduzir Agora" e "Cancelar" e inicia o próximo vídeo automaticamente se não cancelado

### Requirement: Strict offline operation and Nextcloud CSP compliance
The system MUST serve all scripts, styles, icons, and templates exclusively from the local Nextcloud app bundle without external CDN requests or telemetry, complying with Nextcloud Content Security Policy (`default-src 'self'`).

#### Scenario: Loading the app in an air-gapped network
- **GIVEN** a instância Nextcloud opera em rede local isolada sem acesso à internet
- **WHEN** o usuário abre o aplicativo e reproduz um vídeo
- **THEN** 100% da interface, ícones, estilos e controles carregam sem erros de CSP nem requisições de rede para domínios externos

### Requirement: Adjustable subtitle font size control
The system SHALL provide dedicated controls in the player toolbar to decrease and increase subtitle font size within safe readability bounds, applying the selected scale immediately to the subtitle overlay in both windowed and fullscreen modes and persisting it across sessions.

#### Scenario: Increasing and decreasing subtitle font size during playback
- **GIVEN** o usuário está assistindo a um vídeo com legenda local ativa no player (em janela ou em tela cheia)
- **WHEN** o usuário clica no botão de aumentar tamanho da fonte (`A+`) ou diminuir (`A-`)
- **THEN** o tamanho do texto exibido no overlay de legendas é atualizado imediatamente, o indicador percentual na barra exibe o novo valor (entre `75%` e `200%`, em passos de `15%` ou `25%`) e a escolha é salva nas preferências do usuário

#### Scenario: Clamping subtitle font size at minimum and maximum bounds
- **GIVEN** o tamanho da legenda já está no limite mínimo (`75%`) ou máximo (`200%`)
- **WHEN** o usuário clica repetidamente em diminuir (`A-`) ou aumentar (`A+`)
- **THEN** o valor permanece limitado ao intervalo permitido (`75%`–`200%`) sem quebrar o layout do player nem ocultar o vídeo

#### Scenario: Subtitle font size restored across sessions and devices
- **GIVEN** o usuário configurou o tamanho das legendas para `150%` em uma sessão anterior
- **WHEN** o mesmo usuário abre qualquer vídeo com legenda em uma nova sessão ou em outro dispositivo autenticado
- **THEN** o player aplica automaticamente a escala `150%` ao overlay de legendas desde a primeira fala exibida

### Requirement: Player loading spinner during buffering and seek
The system SHALL display an accessible, offline CSS loading spinner overlay inside the video stage whenever a video is opening, buffering, or seeking, and hide it immediately once playback resumes or an error occurs.

#### Scenario: Showing and hiding the spinner during video startup and buffering
- **GIVEN** o usuário clica em um vídeo no catálogo para iniciar a reprodução
- **WHEN** o elemento de vídeo entra nos estados `loadstart`, `waiting` ou `seeking`
- **THEN** o palco do vídeo exibe o spinner centralizado sobre a área do player (tanto em janela quanto em tela cheia), ocultando-o automaticamente assim que o navegador dispara `canplay`, `playing`, `seeked` ou `error`

### Requirement: Responsive seek, fast-forward, and rewind controls
The system SHALL update the displayed playback timestamp immediately on forward/rewind/seek interactions, debounce rapid consecutive seek steps on transcoded streams, cache ffprobe/catalog metadata via Nextcloud cache outside media folders, and fast-seek the backend stream without decoding all preceding frames from timestamp zero whenever supported.

#### Scenario: Rapid consecutive forward or rewind clicks on a transcoded video
- **GIVEN** o usuário está assistindo a um vídeo em modo transcodificado (`FFmpeg`) e clica rapidamente três vezes em `+10s` (ou pressiona `→` três vezes)
- **WHEN** os cliques ocorrem dentro da janela de debounce
- **THEN** a barra de progresso e o tempo exibido avançam imediatamente `+30s`, o spinner de carregamento é exibido e o player dispara apenas uma nova requisição de stream já posicionada no novo instante acumulado

#### Scenario: Seeking backward or forward in a direct-stream video
- **GIVEN** o usuário está assistindo a um vídeo compatível em streaming direto (`.mp4` ou `.webm` via HTTP Range)
- **WHEN** o usuário clica em `-10s`, `+10s` ou arrasta a barra de progresso
- **THEN** o player atualiza `currentTime` diretamente no elemento HTML5 sem reiniciar a sessão de streaming nem perder a trilha de áudio/legenda selecionada

### Requirement: Configurable FFmpeg resource limits and process priority
The system SHALL allow administrators to configure maximum CPU threads per FFmpeg process, maximum concurrent transcoding or probing jobs, and maximum temporary transcode disk cache size (including disabling disk caching), applying reduced CPU/I/O scheduling priority when supported by the host.

#### Scenario: Transcoding honors configured thread limit and reduced priority
- **GIVEN** o administrador configurou o limite de 2 threads para o FFmpeg e prioridade reduzida habilitada
- **WHEN** o usuário inicia a reprodução de um vídeo que requer transcodificação
- **THEN** o sistema executa o processo `ffmpeg` com `-threads 2` e prioridade reduzida configurada, evitando saturação de CPU no servidor

#### Scenario: Exceeding concurrent transcoding limit returns recoverable error
- **GIVEN** o administrador definiu o máximo de 1 transcodificação simultânea e já existe uma transcodificação ativa
- **WHEN** uma segunda requisição de transcodificação é recebida
- **THEN** o sistema recusa o novo processo com status `429 Too Many Requests` e mensagem clara sem derrubar a transcodificação em andamento

#### Scenario: Disabling or capping temporary transcode disk cache
- **GIVEN** o administrador definiu o limite do cache temporário de transcodificação para `0` MB ou para um teto específico em MB
- **WHEN** ocorre uma transcodificação de vídeo
- **THEN** o sistema não grava arquivos `.part`/`.mp4` em disco quando o limite é `0`, ou remove entradas mais antigas respeitando o teto configurado sem escrever nas pastas de mídia

### Requirement: Immediate process and stream termination on client abort or seek
The system MUST abort active direct Range streams, `LoopbackRangeProxy` sessions, and `pipe:0` FFmpeg transcoding pipelines immediately when the playback session is closed, superseded by a seek, or the HTTP client disconnects.

#### Scenario: Closing player terminates pipe-mode FFmpeg transcoding
- **GIVEN** um vídeo não-seekable está sendo transcodificado via `pipe:0` para o usuário
- **WHEN** o usuário fecha o player, troca de vídeo ou encerra a conexão HTTP
- **THEN** o loop de transcodificação detecta o sinal de aborto ou desconexão, encerra o processo `ffmpeg` imediatamente e fecha os descritores de arquivo abertos

#### Scenario: Aborting direct Range stream on client disconnect
- **GIVEN** o servidor está transmitindo um intervalo de bytes em streaming direto
- **WHEN** o cliente HTTP desconecta antes do término do intervalo solicitado
- **THEN** o loop de streaming interrompe a leitura imediatamente e fecha o stream de origem

### Requirement: Minimized redundant reads and concurrent thumbnails on external storage
The system SHALL avoid redundant stream openings during playback startup and probing, prevent full-file local fallback probing on remote/non-local streams, and bound concurrent thumbnail requests in the catalog view.

#### Scenario: Probing remote or external storage files without full-file download
- **GIVEN** um vídeo está armazenado em *External Storage* WebDAV sem caminho local físico disponível
- **WHEN** o endpoint de *probe* consulta os metadados do arquivo
- **THEN** o sistema utiliza o cache distribuído ou lê apenas o cabeçalho inicial limitado do stream sem invocar fallback de leitura integral do arquivo

#### Scenario: Bounded concurrent thumbnail loading in catalog
- **GIVEN** o usuário abre uma pasta contendo dezenas de vídeos em armazenamento externo
- **WHEN** o catálogo renderiza os cartões de vídeo
- **THEN** o frontend limita a concorrência das requisições de miniaturas em andamento, evitando sobrecarga simultânea no servidor e no armazenamento remoto
