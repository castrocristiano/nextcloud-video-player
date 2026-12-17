# Proposal

## Why

Atualmente, o player detecta legendas `.srt` e `.vtt` apenas quando o nome-base do arquivo de legenda coincide exatamente com o nome-base do vídeo (ou começa com `<nome_do_video>.` / `<nome_do_video>_`). Na prática, é comum que arquivos `.srt` na mesma pasta — ou em subpastas de legendas, ou mesmo no dispositivo do usuário — possuam nomes diferentes do arquivo de vídeo, impedindo que apareçam no seletor de legendas do player.

## What Changes

- **Descoberta ampliada na pasta do vídeo (`SubtitleService`)**:
  - Manter prioridade para legendas `.srt`/`.vtt` com o mesmo nome-base do vídeo (com seleção automática preservada apenas para correspondências exatas/prefixadas ou preferência salva).
  - Passar a listar também os demais arquivos `.srt` e `.vtt` legíveis presentes na mesma pasta (e em subpastas convencionais como `Subs/`, `Subtitles/`, `Legendas/`) mesmo quando o nome do arquivo for diferente do nome do vídeo, exibindo rótulo claro com o nome do arquivo.
- **Carregamento manual de legenda local (`.srt`/`.vtt`) no player**:
  - Permitir ao usuário selecionar um arquivo `.srt` ou `.vtt` diretamente pelo seletor/botão de legenda no player (via `<input type="file" accept=".srt,.vtt">`), convertido em memória no navegador para WebVTT (via `TextTrack` / cues em memória) sem enviar nem gravar nada no armazenamento do Nextcloud.
- **Personalização da cor de fundo da legenda (incluindo sem fundo)**:
  - Adicionar seletor de fundo da legenda nos controles do player com opções predefinidas (ex.: Padrão escuro, Preto sólido, Azul escuro e Sem fundo/transparente com sombra de texto para legibilidade), persistindo a escolha nas preferências do usuário.
- **Fora de escopo (Non-goals)**:
  - Não criar, renomear, converter em disco ou gravar arquivos `.srt`/`.vtt` nas pastas de mídia do Nextcloud (preservação estrita do princípio somente-leitura).
  - Não buscar legendas em APIs ou serviços externos (ex.: OpenSubtitles), mantendo operação 100% offline e compatível com CSP.
  - Não extrair legendas embutidas dentro de contêineres `.mkv`/`.mp4` nesta mudança.

## Capabilities

### New Capabilities
- Nenhuma nova capability separada; o comportamento pertence à capability existente `video-streaming-player`.

### Modified Capabilities
- `video-streaming-player`: ampliar o requisito `Local subtitles and audio track selection` para incluir legendas `.srt`/`.vtt` com nome diferente do vídeo na mesma pasta (e subpastas comuns de legendas) e seleção manual de arquivo `.srt`/`.vtt` em memória pelo navegador.

## Impact

- **Backend PHP**: `lib/Service/SubtitleService.php` (descoberta em pasta e subpastas `Subs`/`Subtitles`/`Legendas`, ordenação por prioridade de correspondência) e `tests/Unit/Service/SubtitleServiceTest.php`.
- **Frontend JS/HTML/CSS**: `templates/main.php`, `js/modules/player.js`, `js/main.js`, `css/style.css`, `l10n/` (conversor client-side SRT → WebVTT em memória + controle discreto para carregar `.srt`/`.vtt` local) e `tests/js/catalog_picker_player.test.js`.
- **Segurança & CSP**: `Blob` URLs ou cues em memória gerados localmente pelo navegador sem requisições externas e respeitando permissões nativas do Nextcloud nos arquivos da pasta.
