# Tasks

## 1. Inspeção Avançada de Mídia via FFprobe e Cache

- [x] 1.1 Expandir `FfmpegService::parseFfprobeJsonOutput()` e `buildFfprobeCommand()` para extrair formato de contêiner, bitrate, resolução, FPS, perfil/nível do codec, canais de áudio e listas completas de faixas (`videoStreams`, `audioStreams`, `subtitleStreams`), mantendo retrocompatibilidade das chaves atuais.
- [x] 1.2 Atualizar `StreamController::probe()` e `TranscodeResourceService` para versionar a chave de cache distribuído (`probe_v2_...`) invalidada por `rootId`, caminho, tamanho e `mtime` fora das pastas de mídia.
- [x] 1.3 Adicionar testes unitários PHPUnit em `tests/Unit/Service/MediaStreamAndFfmpegServiceTest.php` e `tests/Unit/Controller/StreamAndPageControllerTest.php` cobrindo metadados completos, múltiplas faixas e invalidação de cache.

## 2. Políticas Administrativas de Estratégia e Aceleração por Hardware

- [x] 2.1 Estender `AdminSettings`, `SettingsController`, `templates/admin.php` e `js/admin.js` com toggles por estratégia de reprodução (`playback_auto_enabled`, `playback_allow_direct`, `playback_allow_remux`, `playback_allow_client_decode`, `playback_allow_audio_only`, `playback_allow_video_only`, `playback_allow_full`) e modo de aceleração por hardware (`hw_accel_mode`: `none`, `auto`, `qsv`, `vaapi`, `nvenc`, `amf`).
- [x] 2.2 Expor as políticas administrativas permitidas no payload inicial carregado pelo frontend em `PageController` / `SettingsController`.
- [x] 2.3 Adicionar testes PHPUnit para validação de permissões de administrador (`403 Forbidden` para não-administradores) e persistência das novas chaves em `IConfig`.

## 3. Modos Seletivos de FFmpeg e Fallback de Hardware no Backend

- [x] 3.1 Estender `FfmpegService::buildTranscodeCommand()` e `StreamController` para suportar seleção explícita do modo (`remux`, `audio_only`, `video_only`, `full`) e `audioStreamIndex`, validando o modo solicitado contra as políticas administrativas (`403 Forbidden` quando não permitido).
- [x] 3.2 Implementar suporte opcional a aceleração por hardware (`qsv`, `vaapi`, `nvenc`, `amf`, `auto`) com fallback automático para `libx264` em software e registro de aviso no log do Nextcloud quando a inicialização de hardware falhar.
- [x] 3.3 Adicionar testes PHPUnit cobrindo geração de comandos para `remux`, `audio_only`, `video_only`, `full`, seleção de faixa de áudio e fallback de aceleração por hardware.

## 4. Detecção de Capacidades do Cliente e Motor de Estratégia (Frontend)

- [x] 4.1 Criar módulo `js/modules/capabilities.js` para detectar suporte do navegador via `HTMLMediaElement.canPlayType()`, `MediaCapabilities` API, MSE e `WebCodecs` (com fallback seguro quando APIs avançadas estiverem ausentes).
- [x] 4.2 Criar módulo `js/modules/strategy.js` implementando a matriz de decisão automática (`Direct Play` → `Remux` → `Client-side decoding` → `Audio-only` → `Video-only` → `Full transcoding`) respeitando políticas do administrador e seleção manual do usuário.
- [x] 4.3 Adicionar testes Vitest cobrindo detecção de capacidades e matriz de seleção automática/manual para cenários MKV+H.264+AAC, MKV+H.264+DTS, AVI/Xvid e restrições de política.

## 5. Decodificação Client-Side Opcional (100% Offline / CSP)

- [x] 5.1 Implementar módulo opcional `js/modules/client-decoder.js` utilizando exclusivamente APIs locais (`WebCodecs` / `Web Audio API` e/ou decoder local embarcado sem CDN) para áudio não suportado nativamente (ex.: AC-3, E-AC-3, DTS), com fallback automático para transcodificação no servidor em caso de erro.
- [x] 5.2 Adicionar testes Vitest validando ativação condicional, fallback seguro e ausência de requisições externas.

## 6. Seletor Manual de Modo e Painel Técnico no Player

- [x] 6.1 Atualizar `templates/main.php`, `js/modules/player.js`, `js/main.js` e `css/style.css` com o seletor de modo de reprodução (exibindo apenas modos permitidos pelo administrador e compatíveis com a mídia atual) mantendo progresso e legendas ao trocar de modo.
- [x] 6.2 Adicionar painel/modal de informações técnicas da reprodução exibindo contêiner original, codecs de entrada e saída, resolução, faixa de áudio ativa, modo de reprodução e processamento (hardware/software, cliente/servidor).
- [x] 6.3 Adicionar traduções (`l10n/`) para os novos textos da interface e testes Vitest para seletor manual e painel de telemetria.

## 7. Validação Final de Qualidade e CI

- [x] 7.1 Executar `openspec validate --all --strict --no-interactive` e confirmar ausência de erros nas especificações.
- [x] 7.2 Executar `php -l`, PHPStan, PHPUnit (com relatório Clover), ESLint e Vitest (com relatório LCOV), garantindo cobertura e conformidade para o Quality Gate do SonarQube.
