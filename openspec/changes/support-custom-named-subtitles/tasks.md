# Tasks

## 1. Descoberta ampliada de legendas no backend PHP

- [x] 1.1 Estender `OCA\FolderVideoPlayer\Service\SubtitleService::discoverSubtitlesForVideo()` em `lib/Service/SubtitleService.php` para incluir arquivos `.srt` e `.vtt` legíveis na mesma pasta com nome diferente do vídeo e em subpastas diretas (`Subs`, `Subtitles`, `Legendas`), adicionando `exactMatch` (`bool`) e ordenando correspondências exatas antes das demais; verificar com `vendor/bin/phpstan analyse`.
- [x] 1.2 Adicionar testes unitários em `tests/Unit/Service/SubtitleServiceTest.php` cobrindo descoberta de `.srt` com nome diferente na mesma pasta, descoberta em subpastas `Subs/`/`Legendas/`, prioridade de `exactMatch`, ignorar arquivos sem permissão de leitura e proteção contra path traversal; verificar com `vendor/bin/phpunit tests/Unit/Service/SubtitleServiceTest.php`.

## 2. Carregamento de legenda local e seleção no player

- [x] 2.1 Adicionar suporte a carregamento de arquivo `.srt`/`.vtt` local do dispositivo no controle de legendas (`templates/main.php`, `css/style.css`, `l10n/`), com parsing e conversão SRT → cues WebVTT em memória (suportando UTF-8 e fallback `windows-1252`, `transcodeBaseOffset` e `subtitleSyncOffset`) em `js/modules/player.js` e `js/main.js`, evitando auto-seleção de faixas com `exactMatch === false`; verificar com `npm run lint`.
- [x] 2.2 Adicionar seletor de cor de fundo da legenda (incluindo opção "Sem fundo" / `none`, `dark`, `black`, `navy`) em `templates/main.php`, `css/style.css`, `js/modules/state.js`, `js/modules/player.js`, `js/main.js` e `l10n/`, persistindo `subtitleBackground` nas preferências do usuário; verificar com `npm run lint`.
- [x] 2.3 Adicionar testes unitários em `tests/js/catalog_picker_player.test.js` validando parsing de `.srt` com vírgula decimal e quebras CRLF, exibição de legenda com nome diferente sem auto-seleção indevida, carregamento de arquivo `.srt` local em memória no player e troca/persistência da cor de fundo da legenda (incluindo modo sem fundo); verificar com `npm run test:coverage`.

## 3. Verificação integrada e qualidade

- [x] 3.1 Executar `openspec validate --all --strict --no-interactive`, `npm run lint`, `npm run test:coverage`, `vendor/bin/phpstan analyse`, `vendor/bin/phpunit` e `npm run sonar:local` confirmando aprovação completa e Quality Gate `PASSED`.
