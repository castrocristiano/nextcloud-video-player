#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

SONAR_URL="${SONAR_LOCAL_URL:-}"
if [ -z "$SONAR_URL" ] && [ -n "${REMOTE_HOST:-}" ]; then
  SONAR_URL="http://${REMOTE_HOST}:9000"
fi

if [ -z "$SONAR_URL" ] || [ -z "${SONAR_TOKEN:-}" ]; then
  echo "Erro: defina SONAR_LOCAL_URL (ou REMOTE_HOST) e SONAR_TOKEN no arquivo .env" >&2
  exit 1
fi

echo "Gerando relatórios de cobertura para o SonarQube..."
mkdir -p build/logs
XDEBUG_MODE=coverage vendor/bin/phpunit --coverage-clover build/logs/clover.xml
npx vitest run --coverage

echo "Executando SonarQube Scan contra o servidor configurado no .env..."
if command -v sonar-scanner >/dev/null 2>&1; then
  sonar-scanner \
    -Dsonar.host.url="${SONAR_URL}" \
    -Dsonar.token="${SONAR_TOKEN}" \
    -Dsonar.qualitygate.wait=true
else
  npx --yes @sonar/scan \
    -Dsonar.host.url="${SONAR_URL}" \
    -Dsonar.token="${SONAR_TOKEN}" \
    -Dsonar.qualitygate.wait=true
fi
