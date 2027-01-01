# folder-configuration Specification (Delta)

## ADDED Requirements

### Requirement: Admin playback strategy and hardware acceleration policies
The system SHALL allow Nextcloud administrators to configure which playback strategies (`Automatic intelligent playback`, `Direct Play`, `Remux`, `Client-side decoding`, `Audio-only transcoding`, `Video-only transcoding`, `Full transcoding`) and hardware acceleration options (disabled, auto, Quick Sync, VA-API, NVENC, AMD) are permitted across the application.

#### Scenario: Administrator restricts server-side full transcoding
- **GIVEN** um administrador autenticado acessa as configurações de administração do aplicativo
- **WHEN** o administrador desmarca `Full transcoding` e mantém habilitados `Direct Play`, `Remux` e `Audio-only transcoding`
- **THEN** as configurações são persistidas via `IConfig` e nenhuma sessão de usuário consegue iniciar transcodificação completa de vídeo e áudio

#### Scenario: Non-admin attempts to modify playback policies
- **GIVEN** um usuário comum sem privilégios de administrador está autenticado
- **WHEN** esse usuário envia requisição para alterar políticas de estratégia de reprodução ou aceleração por hardware
- **THEN** o sistema recusa a requisição com `403 Forbidden` e mantém as políticas administrativas inalteradas
