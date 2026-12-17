# Design

## Context

Veja `proposal.md` (Why) para a motivação. Atualmente, `OCA\FolderVideoPlayer\Service\SubtitleService::discoverSubtitlesForVideo()` exige que o nome-base do `.srt`/`.vtt` seja igual ao do vídeo ou comece com `<videoBase>.` ou `<videoBase>_`. Além disso, `VideoPlayerController` no frontend aceita apenas faixas retornadas no catálogo pelo endpoint `/api/v1/subtitles/{rootId}`.

Restrições inegociáveis do projeto:
- Pastas de mídia são estritamente somente-leitura.
- Operação 100% offline e aderente à CSP do Nextcloud (`default-src 'none'`, `media-src 'self'`, `script-src` com nonce, `blob:`/`data:` apenas quando compatível ou cues em memória via `TextTrack` / overlay).

## Goals / Non-Goals

**Goals:**
- Expor no catálogo e no player legendas `.srt`/`.vtt` na mesma pasta (ou subpastas `Subs/`, `Subtitles/`, `Legendas/`) mesmo quando o nome do arquivo diferir do nome do vídeo.
- Evitar que legendas com nome diferente (ex.: de outros episódios na mesma pasta) sejam ativadas automaticamente por engano quando o usuário não selecionou manualmente.
- Permitir carregar um arquivo `.srt` ou `.vtt` local do dispositivo do usuário diretamente no player em memória, compatível com seek em transcodificação (`offset`) e ajuste manual de sincronia (`delay`).

**Non-Goals:**
- Gravar, copiar ou renomear legendas no armazenamento Nextcloud.
- Extrair legendas embutidas de contêineres de vídeo via FFmpeg.

## Decisions

1. **Descoberta em `SubtitleService` com flag `exactMatch`**:
   - *Decisão*: `discoverSubtitlesForVideo()` continua retornando a lista de legendas da pasta, agora incluindo:
     1) Correspondências exatas/prefixadas com o vídeo (`exactMatch: true`), ordenadas primeiro;
     2) Demais arquivos `.vtt`/`.srt` legíveis na mesma pasta e em subpastas diretas `Subs`, `Subtitles`, `Legendas` (`exactMatch: false`), exibindo `<filename> (.ext)` como rótulo.
   - *Alternativa considerada*: Exigir apenas seleção manual via picker de arquivos do Nextcloud. Rejeitada porque exige requisições extras por vídeo quando a legenda já está na mesma pasta ou em `Subs/`.
   - *Comportamento de auto-seleção*: No frontend (`player.js`), a seleção automática inicial aplica-se somente se houver correspondência `exactMatch === true` (ou preferência explícita do usuário que coincida com `lang`/`label`). Legendas `exactMatch === false` ficam disponíveis no seletor para escolha explícita, evitando que a legenda do Episódio 01 seja ativada automaticamente no Episódio 02 em pastas com vários episódios.

2. **Carregamento local no navegador via `TextTrack` / cues em memória (sem `blob:` bloqueado por CSP)**:
   - *Decisão*: Ao escolher um arquivo `.srt` ou `.vtt` pelo `<input type="file" accept=".srt,.vtt">`, o frontend lê o texto via `file.text()`, converte `.srt` para cues WebVTT (normalizando `\r\n`, convertendo vírgula decimal `,` em `.` nos timestamps e removendo numeração sequencial), e injeta os `VTTCue` diretamente em um `videoElement.addTextTrack('subtitles', label, lang)` (ou fallback de lista de cues para o overlay customizado já existente no `player.js`), aplicando `transcodeBaseOffset` e `subtitleSyncOffset` dinamicamente no `renderSubtitleOverlayText`.
   - *Alternativa considerada*: Criar `URL.createObjectURL(new Blob(...))` e atribuir a `<track src="blob:...">`. Rejeitada porque a CSP padrão do Nextcloud 34 define `default-src 'none'` sem `blob:` liberado para tracks em todos os navegadores, enquanto `addTextTrack()` + `VTTCue` / overlay DOM funciona 100% offline sem requisições de rede nem violação de CSP.

3. **Segurança e validação de caminhos**:
   - *Decisão*: Subpastas `Subs`/`Subtitles`/`Legendas` são inspecionadas apenas um nível abaixo da pasta do vídeo usando os nós já resolvidos pela API nativa do Nextcloud (`Folder::getDirectoryListing()`), preservando validação de `isReadable()` e defesa contra `..` em `StreamController::subtitle()`.

4. **Cor de fundo da legenda via variável CSS e preferência `subtitleBackground`**:
   - *Decisão*: Adicionar controle `<select id="subtitleBgSelect">` nos controles de legenda (`templates/main.php`) com presets `dark` (padrão `rgba(0, 0, 0, 0.72)`), `black` (`rgba(0, 0, 0, 0.95)`), `navy` (`rgba(15, 23, 42, 0.85)`) e `none` (`transparent` + `text-shadow` reforçado para legibilidade), aplicando `--ncvp-subtitle-bg` / atributo `data-subtitle-bg` em `.ncvp-subtitle-overlay` e salvando `subtitleBackground` nas preferências do usuário (`state.js` + `PreferencesController`).
   - *Alternativa considerada*: `<input type="color">` livre. Rejeitada porque não permite facilmente representar opacidade nem a opção explícita "Sem fundo" de forma acessível com teclado/TV.

## Risks / Trade-offs

- **Pastas com muitos episódios e muitos `.srt`**: Se uma pasta tiver 20 vídeos e 20 `.srt` com nomes diferentes, cada vídeo listará os `.srt` da pasta. → *Mitigação*: Priorizar `exactMatch` no topo da lista, limitar subpastas verificadas a nomes convencionais (`Subs`, `Subtitles`, `Legendas`) e não auto-selecionar faixas não exatas.
- **Encoding legado (ISO-8859-1 / Windows-1252) em `.srt` local carregado pelo navegador**: `.text()` assume UTF-8. → *Mitigação*: Ler `ArrayBuffer` e tentar `TextDecoder('utf-8', { fatal: true })` com fallback para `TextDecoder('windows-1252')`, espelhando o `ensureUtf8()` do backend PHP.
