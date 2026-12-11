# Design

## Context

Consulte `proposal.md` para a motivação. O projeto já adota a arquitetura nativa de localização do Nextcloud (`OCP\IL10N` no backend PHP e `OC.L10N` / `window.t` / `window.n` no frontend via `js/modules/i18n.js` e `js/main.js`), além de metadados multi-idioma em `appinfo/info.xml`.

## Goals / Non-Goals

**Goals:**
- Entregar suporte completo ao idioma Espanhol (`es`) usando exclusivamente os mecanismos nativos de `l10n/` do Nextcloud.
- Garantir 100% de paridade de chaves entre `l10n/es.{json,js}` e `l10n/pt_BR.{json,js}` por meio de testes automatizados.
- Manter `appinfo/info.xml` válido contra o schema XSD oficial da Nextcloud App Store com `lang="es"`.

**Non-Goals:**
- Alterar controllers PHP, serviços ou módulos JS de negócio.
- Adicionar seletores de idioma próprios ou dependências/CDNs externos.

## Decisions

1. **Código de locale `es` genérico (Espanhol padrão) em vez de variante regional (`es_ES` / `es_419`)**:
   - *Motivo:* No Nextcloud, `es` é o catálogo base de espanhol utilizado pela maioria das instalações e serve como fallback natural para variantes regionais configuradas no perfil do usuário.
   - *Alternativa considerada:* Criar `es_ES` ou múltiplos arquivos regionais — descartada por duplicação desnecessária neste momento.
2. **Regra de pluralização padrão do Espanhol (`nplurals=2; plural=(n != 1);`)**:
   - *Motivo:* Em espanhol, `0` utiliza plural (diferente do português brasileiro que usa `n > 1`), seguindo o padrão CLDR/GNU gettext para `es`.
3. **Validação automatizada de paridade de chaves e XSD**:
   - *Motivo:* Evita regressões futuras onde uma nova string seja adicionada em `pt_BR` ou nos templates sem atualização em `es`.

## Risks / Trade-offs

- [Risco] Divergência de chaves ou placeholders (`{time}`, `{query}`, `%n`) entre `pt_BR` e `es` → **Mitigação:** teste unitário comparando chaves e placeholders entre `l10n/pt_BR.json`, `l10n/es.json` e `l10n/es.js`.
- [Risco] Quebra de validação XSD da Nextcloud App Store em `appinfo/info.xml` → **Mitigação:** validar `appinfo/info.xml` com `xmllint` contra o schema XSD oficial na tarefa de verificação.
