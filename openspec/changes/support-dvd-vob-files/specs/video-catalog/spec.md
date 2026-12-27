# Spec Delta

## MODIFIED Requirements

### Requirement: Hierarchical folder and video listing
The system SHALL list only subfolders and recognized video files inside a selected configured root folder, showing readable name, file size, and last modification date while hiding non-video and hidden files by default, and omitting DVD-Video menu files (`VIDEO_TS.VOB` and `VTS_nn_0.VOB`).

#### Scenario: Listing a root folder containing mixed files
- **GIVEN** uma pasta configurada contém subpastas, arquivos de vídeo suportados (`.mp4`, `.webm`, `.mkv`, `.avi`, `.mov`, `.m4v`, `.ogv`, `.wmv`, `.flv`, `.ts`, `.rmvb`, `.vob`), documentos PDF e arquivos ocultos iniciados por `.`
- **WHEN** o usuário abre essa pasta no catálogo
- **THEN** o sistema exibe apenas as subpastas visíveis e os arquivos de vídeo reconhecidos, com nome, tamanho formatado e data de modificação, omitindo documentos não-vídeo e arquivos ocultos

#### Scenario: Opening an empty folder or library without configured roots
- **GIVEN** o usuário não possui nenhuma pasta configurada acessível ou abre uma subpasta sem vídeos nem subpastas
- **WHEN** o catálogo é carregado
- **THEN** a interface exibe um estado vazio informativo com ação direta para abrir o gerenciador de pastas, sem tela em branco nem erro técnico

#### Scenario: Listing a DVD VIDEO_TS folder
- **GIVEN** uma pasta `VIDEO_TS` contém `VIDEO_TS.VOB`, `VTS_01_0.VOB`, `VTS_01_1.VOB`, `VTS_01_2.VOB` e arquivos `.IFO`/`.BUP`
- **WHEN** o usuário abre essa pasta no catálogo
- **THEN** o sistema lista apenas `VTS_01_1.VOB` e `VTS_01_2.VOB` como vídeos, omitindo os menus e os arquivos de índice do DVD
