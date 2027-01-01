# Proposal

## Why

Atualmente, quando a transcodificação via FFmpeg está habilitada para contêineres ou codecs incompatíveis (como arquivos `.mkv` com vídeo H.264 e áudio AC-3/DTS, ou formatos legados `.avi`/Xvid), o aplicativo realiza re-encoding de áudio (e, para codecs de vídeo diferentes de H.264, re-encoding completo de vídeo e áudio), gerando consumo elevado de CPU no servidor/NAS e demora no início da reprodução. Além disso, o player ainda não detecta as capacidades reais do navegador do cliente nem oferece modos seletivos como remuxing puro (`-c:v copy -c:a copy`), transcodificação apenas de vídeo, decodificação client-side opcional, seleção manual de estratégia pelo usuário, aceleração por hardware ou exibição de telemetria técnica da reprodução.

## What Changes

- **Inspeção avançada via FFprobe**: estender o `probe` de mídia para extrair formato de contêiner, todas as faixas de vídeo/áudio/legenda, resolução, taxa de quadros (`fps`), bitrate, perfil/nível do codec e configuração de canais de áudio, mantendo o cache distribuído invalidado por tamanho e `mtime` fora das pastas de mídia.
- **Detecção de capacidades no cliente**: detectar no navegador os codecs e contêineres suportados por meio de `HTMLMediaElement.canPlayType()`, `MediaCapabilities` API, MSE e WebCodecs (quando disponíveis).
- **Motor de estratégia automática e seletiva**: escolher automaticamente o modo de menor custo computacional compatível na ordem: `Direct Play` → `Remux` (`-c:v copy -c:a copy`) → `Client-side decoding` (opcional) → `Audio-only transcoding` (`-c:v copy`) → `Video-only transcoding` (`-c:a copy`) → `Full transcoding`.
- **Modos seletivos de FFmpeg e aceleração por hardware**: suportar remuxing, transcodificação apenas de áudio, transcodificação apenas de vídeo, transcodificação completa e detecção/uso opcional de aceleração por hardware (Quick Sync, VA-API, NVENC, AMD) com fallback automático para software.
- **Decodificação client-side opcional**: oferecer decodificação opcional no cliente (via WebAssembly/WebCodecs embarcado localmente, 100% offline e compatível com CSP) para faixas de áudio não suportadas nativamente pelo navegador (como AC-3, E-AC-3 e DTS).
- **Políticas administrativas de reprodução**: adicionar na tela de administração toggles para habilitar/restringir cada estratégia (`Direct Play`, `Remux`, `Client-side decoding`, `Audio-only`, `Video-only`, `Full transcoding`, `Hardware acceleration`), complementando os limites de recursos já existentes (`ffmpeg_threads`, `max_concurrent_transcodes`, `ffmpeg_low_priority`, `transcode_cache_max_mb`).
- **Seletor manual e painel técnico no player**: permitir que o usuário escolha manualmente entre os modos permitidos/compatíveis e visualize informações técnicas da reprodução (contêiner original, codecs de entrada/saída, resolução, faixa de áudio ativa, modo de reprodução e processamento hardware/software).

### Out of Scope / Non-goals
- Substituir o player integrado por players externos ou abrir links em aplicativos nativos de terceiros.
- Realizar download completo em segundo plano ou gravar cópias permanentes/arquivos auxiliares dentro das pastas de mídia configuradas (mantém-se a restrição estrita de somente-leitura).
- Usar CDNs externas ou telemetria remota para bibliotecas WebAssembly/decodificadores (todos os assets devem ser servidos localmente pelo bundle do app conforme CSP `default-src 'self'`).

## Capabilities

### New Capabilities
- `playback-strategy-and-telemetry`: Detecção de capacidades do navegador, matriz de decisão automática de estratégia de reprodução, seletor manual de modo no player e exibição de informações técnicas da sessão de reprodução.

### Modified Capabilities
- `video-streaming-player`: Expansão dos metadados do `ffprobe`, suporte a modos seletivos no FFmpeg (`remux`, `audio-only`, `video-only`, `full`), decodificação client-side opcional e aceleração por hardware opcional com fallback para software.
- `folder-configuration`: Inclusão de políticas administrativas por estratégia de reprodução e aceleração por hardware nas configurações de administração do aplicativo.

## Impact

- **Backend PHP**: `lib/Service/FfmpegService.php`, `lib/Service/TranscodeResourceService.php`, `lib/Controller/StreamController.php`, `lib/Controller/SettingsController.php`, `lib/Settings/AdminSettings.php`, `templates/admin.php`.
- **Frontend JS/CSS**: `js/modules/player.js`, `js/main.js`, `js/admin.js`, `css/style.css`, `templates/main.php`, e eventuais módulos locais offline de detecção/decodificação client-side.
- **Testes e Qualidade**: novos testes unitários em `tests/Unit/` (PHPUnit) e `tests/js/` (Vitest), respeitando `declare(strict_types=1);`, PHPStan, ESLint e Quality Gate do SonarQube.
- **Segurança e Permissões**: todos os endpoints continuam validando autenticação Nextcloud, proteção CSRF, isolamento de pastas do usuário, defesa contra path traversal e operação estritamente somente-leitura sobre pastas de mídia.
