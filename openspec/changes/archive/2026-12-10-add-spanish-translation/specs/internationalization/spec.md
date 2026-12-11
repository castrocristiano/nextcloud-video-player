# Spec Delta

## ADDED Requirements

### Requirement: Complete Spanish (es) localization catalog
The system SHALL provide a complete Spanish (`es`) translation catalog in `l10n/es.json` and `l10n/es.js` covering 100% of the translatable backend and frontend strings, placeholders, and pluralization rules (`nplurals=2; plural=(n != 1);`).

#### Scenario: User with Spanish locale opens the app
- **GIVEN** um usuário autenticado possui o idioma do perfil no Nextcloud configurado para Espanhol (`es`)
- **WHEN** o usuário abre o aplicativo, o seletor de pastas, o player, o painel de sessões ou as configurações de administração
- **THEN** todos os textos visíveis, botões, mensagens de erro, estados vazios e rótulos de acessibilidade são exibidos em Espanhol (`es`) e as datas respeitam o locale ativo

#### Scenario: Countable UI labels apply Spanish pluralization rules
- **GIVEN** uma pasta ou lista contém 1 item (`n = 1`) ou múltiplos itens (`n = 0` ou `n > 1`)
- **WHEN** a interface renderiza mensagens pluralizáveis para um usuário com idioma `es`
- **THEN** o catálogo aplica corretamente a regra `nplurals=2; plural=(n != 1);` sem chaves cruas ou placeholders sem interpolação

#### Scenario: Parity and validity against base catalog
- **GIVEN** os catálogos `l10n/pt_BR.json` e `l10n/es.json` (e seus equivalentes `.js`)
- **WHEN** a suíte de testes automatizados valida os arquivos de localização
- **THEN** `l10n/es.json` e `l10n/es.js` possuem exatamente o mesmo conjunto de chaves que `l10n/pt_BR.json` / `l10n/pt_BR.js`, com JSON e JavaScript válidos e sem valores vazios

## MODIFIED Requirements

### Requirement: Multi-language catalog metadata in Nextcloud App Store
The system SHALL provide application name, summary, and description in `appinfo/info.xml` with English (`en`) as the default language and localized entries for Brazilian Portuguese (`pt_BR`) and Spanish (`es`), ready to receive additional language entries.

#### Scenario: Viewing the app in the Nextcloud Apps catalog in different locales
- **GIVEN** o aplicativo está publicado no catálogo do Nextcloud com metadados padrão em inglês e traduções `pt_BR` e `es`
- **WHEN** administradores consultam o catálogo de aplicativos em `en`, `pt_BR` ou `es`
- **THEN** o catálogo apresenta o nome, o resumo e a descrição no idioma correspondente (e em inglês como padrão para idiomas ainda não traduzidos)
