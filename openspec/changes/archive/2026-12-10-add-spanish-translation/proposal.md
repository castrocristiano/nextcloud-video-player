# Proposal

## Why

Atualmente o aplicativo `folder_video_player` oferece suporte apenas a Inglês (`en`, idioma padrão) e Português do Brasil (`pt_BR`). Adicionar a tradução completa para Espanhol (`es`) amplia a acessibilidade e a adoção do aplicativo na comunidade Nextcloud de língua espanhola, mantendo a arquitetura 100% offline, somente-leitura e sem alterações na lógica de negócio.

## What Changes

- Adicionar catálogo completo de traduções em Espanhol (`l10n/es.json` e `l10n/es.js`) cobrindo todas as strings de interface, mensagens de erro, estados vazios, pluralizações, player, painel de sessões e configurações de administração presentes em `l10n/pt_BR.json` / `l10n/pt_BR.js`.
- Adicionar metadados localizados em Espanhol (`lang="es"`) para `<name>`, `<summary>` e `<description>` em `appinfo/info.xml`, mantendo compatibilidade estrita com o schema XSD da Nextcloud App Store.
- Atualizar a especificação de `internationalization` para contemplar o suporte oficial ao idioma Espanhol (`es`) com pluralização regional e metadados na loja.
- **Fora de escopo (Non-goals):** alterações em regras de negócio PHP/JS, adição de seletores manuais de idioma fora das preferências nativas do Nextcloud, uso de APIs/CDNs externos ou modificação de arquivos em pastas de mídia.

## Capabilities

### New Capabilities
- Nenhuma nova capacidade é criada; a entrega estende a capacidade existente de internacionalização.

### Modified Capabilities
- `internationalization`: inclusão do catálogo oficial em Espanhol (`es`), regras de pluralização (`nplurals=2; plural=(n != 1);`) e metadados `lang="es"` em `appinfo/info.xml`.

## Impact

- `l10n/es.json` e `l10n/es.js` (novos arquivos de catálogo Nextcloud L10N).
- `appinfo/info.xml` (novas entradas `lang="es"` validadas contra o XSD oficial da Nextcloud App Store).
- `tests/` (verificação automatizada de paridade de chaves entre `pt_BR` e `es`, sintaxe JSON/JS e validação XSD de `appinfo/info.xml`).
- Nenhuma alteração em controllers, serviços PHP, rotas HTTP, banco de dados ou módulos de player/catálogo.
