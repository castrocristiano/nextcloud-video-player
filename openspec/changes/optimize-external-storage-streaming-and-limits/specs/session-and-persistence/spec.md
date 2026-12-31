# Spec Delta

## ADDED Requirements

### Requirement: Atomic session transition on seek and stream mode switch
The system SHALL transition playback sessions cleanly when seeking in transcoded streams or switching stream modes, ensuring the previous stream is signaled to abort before or as the new session token becomes active without triggering spurious `403` or `429` errors.

#### Scenario: Rapid seeking in transcoded video does not trigger 429 or 403
- **GIVEN** o administrador configurou `max_concurrent_sessions = 1` e o usuário está assistindo a um vídeo transcodificado
- **WHEN** o usuário realiza múltiplos saltos (*seeks*) na barra de progresso
- **THEN** o cliente encerra ou substitui a sessão anterior de forma coordenada antes de abrir o novo stream, mantendo a reprodução funcional sem retornar `429 Too Many Requests` nem `403 Forbidden` ao elemento de vídeo

#### Scenario: Closing player prevents subsequent stream retries with ended token
- **GIVEN** o usuário fecha o player enquanto uma sessão de streaming estava ativa
- **WHEN** o elemento de vídeo é limpo no cliente e o endpoint de encerramento é chamado
- **THEN** o cliente interrompe requisições pendentes do vídeo antes de encerrar a sessão e o backend sinaliza imediatamente o aborto dos streams associados àquele token
