# Proposal

## Why

Pastas `VIDEO_TS` de DVDs aparecem vazias no catálogo porque a extensão `.vob` não está em nenhuma lista de formatos suportados. Além disso, contêineres MPEG-PS (`.vob`, `.mpg`) não informam a duração no cabeçalho, única parte lida hoje pelo `ffprobe`, o que deixa a barra de *seek* sem duração total.

## What Changes

- Reconhecer `.vob` como formato legado (`video/dvd`) no catálogo, na busca, no streaming e no player, com transcodificação imediata.
- Ocultar os arquivos de menu do DVD (`VIDEO_TS.VOB` e `VTS_nn_0.VOB`).
- Quando o cabeçalho não informar a duração, consultá-la com acesso aleatório ao arquivo via `LoopbackRangeProxy`.
- **Fora de escopo (Non-goals)**: unir as partes de um mesmo título em um único vídeo, navegar por menus de DVD, decifrar CSS, ler `.iso` e desentrelaçar o vídeo.

## Capabilities

### New Capabilities
- Nenhuma.

### Modified Capabilities
- `video-catalog`: listar títulos `.vob` e omitir menus de DVD.
- `video-streaming-player`: transcodificar `.vob` e obter a duração quando ausente do cabeçalho.

## Impact

- **Backend PHP**: `VideoCatalogService`, `FfmpegService`, `StreamController`.
- **Frontend JS**: `js/modules/player.js` e `js/main.js`.
- **Dependência**: a reprodução de `.vob` exige `ffmpeg`/`ffprobe` habilitados pelo administrador, pois navegadores não decodificam MPEG-2.
