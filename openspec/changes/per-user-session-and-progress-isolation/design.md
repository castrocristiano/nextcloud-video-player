# Design

## Context

As tabelas relacionais (`ncvp_playback_sessions`, `ncvp_playback_progress`, `ncvp_user_preferences` e `ncvp_folders`) já armazenam `user_id` e os serviços PHP já filtram consultas por `$userId`. Contudo, uma auditoria do fluxo completo identificou dois pontos em que dados entre usuários podem colidir quando dois usuários utilizam o mesmo navegador ou acessam pastas globais compartilhadas:
1. No frontend (`js/modules/state.js` e `js/main.js`), `PREFS_CACHE_KEY` (`"ncvp:prefs"`) não era particionado por `userId`, e `state.userId` só era preenchido após `loadRoots()` (depois da leitura inicial do `localStorage`).
2. Nos caches de streaming no backend (`StreamController.php` e `FfmpegService.php`), a chave do cache de disco (`ncvp_transcode_cache`) e do cache de blocos (`ncvp_media_blocks`) não incluía o `userId`.

## Goals / Non-Goals

**Goals:**
- Garantir que `state.userId` esteja disponível já na inicialização da página (`data-user-id` em `#ncvp-app` em `templates/main.php`, populado por `PageController::index()`).
- Particionar `localStorage` de preferências (`ncvp:prefs:<userId>`) e progresso (`ncvp:progress:<userId>:<videoId>`) estritamente por usuário autenticado, ignorando a chave legada sem `userId`.
- Incluir `hash('sha256', $userId)` na composição de chave de `ncvp_transcode_cache` (`StreamController`) e `ncvp_media_blocks` (`FfmpegService`), mantendo a verificação de sessão e permissão Nextcloud antes de qualquer acesso ao cache.
- Cobrir cenários multiusuário (`alice` vs `bob`) em PHPUnit e Vitest.

**Non-Goals:**
- Criar nova migração de banco de dados (a estrutura atual já contém `user_id` indexado).
- Alterar o comportamento de pastas globais compartilhadas definidas pelo administrador (elas continuam visíveis a quem tem permissão no Nextcloud, mas com estado de reprodução e cache isolados por usuário).

## Decisions

1. **Injeção de `userId` no DOM inicial (`templates/main.php` / `PageController.php`)**:
   - `PageController::index()` passa `userId` para o template `main.php`, que renderiza `data-user-id` no elemento `#ncvp-app`.
   - `createAppState(initialUserId)` recebe esse valor imediatamente no boot antes de chamar `loadCachedPreferences(userId)`.
   - *Alternativa descartada*: aguardar `GET /api/v1/roots` para só então carregar preferências locais, o que causaria *flash* visual na ordenação e no tamanho de legenda.
2. **Particionamento de chaves em `localStorage`**:
   - `getPrefsCacheKey(userId)` retorna `ncvp:prefs:${userId || "anon"}`. Quando `userId` não está definido (`""`), evita gravar/ler preferências compartilhadas entre usuários autenticados.
3. **Particionamento de cache no servidor**:
   - Em `StreamController::stream()`, `$cachePrefix` passa a incluir `$userId` (`'blk_' . hash('sha256', $userId . '|' . $rootId . '|' . $resolved['relativePath'] . '|' . $fileSize . '|' . $mtime)`), garantindo isolamento completo também em `ncvp_media_blocks` e `ncvp_transcode_cache`.

## Risks / Trade-offs

- **Duplicação de cache em disco para vídeos globais assistidos por múltiplos usuários**: como `$userId` entra no hash do `ncvp_transcode_cache`, dois usuários assistindo exatamente o mesmo filme transcodificado terão entradas separadas no limite LRU de 2 GB em `/tmp/ncvp_transcode_cache`, priorizando isolamento estrito por usuário conforme solicitado.
