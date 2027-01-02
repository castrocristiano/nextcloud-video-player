# Design

## Context

Veja `proposal.md` (Why). `probeStreamHeader()` envia apenas os primeiros 512 KB ao `ffprobe`. Em MPEG-PS a duração é calculada a partir dos timestamps do início e do fim do arquivo, portanto não pode ser obtida só com o cabeçalho.

## Goals / Non-Goals

**Goals:** listar e reproduzir `.vob` com *seek* funcional; preservar o princípio somente-leitura.

**Non-Goals:** unir partes de um título, menus, CSS, `.iso` e desentrelaçamento.

## Decisions

1. **Duração via `LoopbackRangeProxy`**: novo método `FfmpegService::probeSeekableStreamDuration()`, que reutiliza o proxy da transcodificação. Só é executado quando a duração do cabeçalho é zero, com limite de 20 s; em caso de falha retorna `0.0` e a reprodução continua. Usa o mesmo `cacheKeyPrefix` da transcodificação, que assim reaproveita os blocos inicial e final já lidos em armazenamento remoto. *Alternativa rejeitada*: copiar o arquivo para disco temporário, custoso para partes de 1 GB.
2. **Menus filtrados em `isSupportedVideoFilename()`**: ponto único usado por listagem, busca e streaming.

## Risks / Trade-offs

- **Armazenamento remoto lento**: a consulta extra lê o início e o fim do arquivo. → *Mitigação*: tempo limite e cache de 24 h já existente.
- **Timestamps descontínuos em alguns DVDs**: a duração calculada pode ser imprecisa. → Limitação aceita do `ffprobe` sem leitura dos `.IFO`.
