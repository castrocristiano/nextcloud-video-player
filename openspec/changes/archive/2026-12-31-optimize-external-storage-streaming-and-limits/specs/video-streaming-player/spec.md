# Spec Delta

## ADDED Requirements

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
