# Spec Delta

## MODIFIED Requirements

### Requirement: Local subtitles and audio track selection
The system SHALL detect `.vtt` and `.srt` subtitle files in the video folder and standard subtitle subfolders (including files with different filenames, prioritizing exact video matches), convert `.srt` to WebVTT in memory, allow loading a local `.srt`/`.vtt` file from the user's device in memory, and expose subtitle and browser audio track selection in the player controls.

#### Scenario: Loading matching SRT and VTT local subtitles
- **GIVEN** um vídeo `Episodio01.mp4` possui na mesma pasta os arquivos `Episodio01.pt-BR.srt` e `Episodio01.en.vtt`
- **WHEN** o usuário abre `Episodio01.mp4` no player
- **THEN** ambas as faixas aparecem no seletor de legendas com rótulos legíveis (`pt-BR`, `en`), podendo ser ativadas, alternadas ou desativadas sem criar arquivos `.vtt` no armazenamento do usuário

#### Scenario: Discovering SRT subtitles with a different filename in the same folder or subtitle subfolder
- **GIVEN** um vídeo `Filme.mkv` está na mesma pasta que `Legenda.PT-BR.srt` ou possui `Subs/Portugues.srt` com permissão de leitura
- **WHEN** o usuário abre `Filme.mkv` no player
- **THEN** o seletor de legendas lista as faixas encontradas com o nome do arquivo identificável para seleção manual, mantendo prioridade para correspondências exatas do vídeo e sem criar ou renomear arquivos no armazenamento

#### Scenario: Loading a local SRT file from the user's device in memory
- **GIVEN** o usuário está reproduzindo um vídeo sem legenda correspondente na pasta
- **WHEN** o usuário seleciona um arquivo `.srt` local do seu dispositivo através do controle de legenda do player
- **THEN** o navegador lê e converte o `.srt` para WebVTT em memória, exibe a legenda sincronizada com o vídeo (respeitando deslocamento de seek/transcodificação e ajuste de sincronia) e não envia nem grava o arquivo no Nextcloud

#### Scenario: Changing subtitle background color including transparent mode
- **GIVEN** o usuário está reproduzindo um vídeo com legenda ativa no player
- **WHEN** o usuário altera a opção de cor de fundo da legenda (entre fundo escuro padrão, preto opaco, azul escuro ou "Sem fundo")
- **THEN** o overlay de legenda aplica imediatamente o fundo escolhido (ou fundo transparente mantendo sombra de texto legível no modo sem fundo) e persiste a preferência do usuário

#### Scenario: Rejecting unauthorized or path-traversal subtitle paths and unsupported formats
- **GIVEN** uma requisição de legenda aponta para caminho com `..`, arquivo fora das pastas configuradas, arquivo sem permissão de leitura ou extensão diferente de `.vtt`/`.srt`
- **WHEN** o endpoint de legendas ou o carregador local processa o arquivo
- **THEN** o acesso é rejeitado com erro apropriado sem expor conteúdo fora da pasta permitida e sem quebrar a reprodução do vídeo

#### Scenario: Audio track selector fallback
- **GIVEN** um vídeo possui apenas uma faixa de áudio ou o navegador do cliente não expõe `audioTracks`
- **WHEN** o vídeo é carregado no player
- **THEN** o controle de faixas de áudio exibe o estado padrão sem quebrar a reprodução
