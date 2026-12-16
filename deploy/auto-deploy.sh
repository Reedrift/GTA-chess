#!/usr/bin/env bash
# Auto-pull & deploy script for self-hosted Docker Compose deployments.
# Keeps site-specific .env, audio/, engine/, and var/ outside the git repo (./app).
#
# Usage:
#   STACK_DIR=/path/to/chess BRANCH=main SERVICE=chess bash auto-deploy.sh
#
# Suggested cron (every 3 minutes):
#   */3 * * * * STACK_DIR=/home/user/chess /home/user/chess/auto-deploy.sh >> /home/user/chess/auto-deploy.log 2>&1

set -euo pipefail

STACK_DIR="${STACK_DIR:-$PWD}"
APP_DIR="${APP_DIR:-$STACK_DIR/app}"
BRANCH="${BRANCH:-main}"
REMOTE="${REMOTE:-origin}"
SERVICE="${SERVICE:-chess}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:4317/api/health}"
BUILD_IMAGE="${BUILD_IMAGE:-auto}" # auto | always | never
LOCK_FILE="${LOCK_FILE:-$STACK_DIR/.auto-deploy.lock}"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  exit 0
fi

log() {
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

if [[ ! -d "$APP_DIR/.git" ]]; then
  log "ERROR: $APP_DIR is not a git repository."
  exit 1
fi

cd "$APP_DIR"
git fetch --quiet "$REMOTE" "$BRANCH"

OLD_REV="$(git rev-parse HEAD)"
NEW_REV="$(git rev-parse "$REMOTE/$BRANCH")"

if [[ "$OLD_REV" == "$NEW_REV" ]]; then
  exit 0
fi

log "Updating $APP_DIR from ${OLD_REV:0:8} to ${NEW_REV:0:8}"

CHANGED_FILES="$(git diff --name-only "$OLD_REV" "$NEW_REV")"
NEED_NPM_CI=0
NEED_IMAGE_BUILD=0

if [[ ! -d "$APP_DIR/node_modules" ]] || grep -Eq '^package(-lock)?\.json$' <<<"$CHANGED_FILES"; then
  NEED_NPM_CI=1
fi
if [[ "$BUILD_IMAGE" == "always" ]] || { [[ "$BUILD_IMAGE" == "auto" ]] && grep -Eq '^(Dockerfile|requirements-xiaozu\.txt)$' <<<"$CHANGED_FILES"; }; then
  NEED_IMAGE_BUILD=1
fi

restart_and_verify() {
  local rebuild="$1"
  cd "$STACK_DIR"
  if [[ "$rebuild" == "1" ]] && docker compose config --services >/dev/null 2>&1 && docker compose config | grep -Eq '^[[:space:]]+build:'; then
    log "Rebuilding container image for service $SERVICE..."
    docker compose build "$SERVICE"
  fi
  docker compose up -d --force-recreate "$SERVICE"

  for _ in $(seq 1 30); do
    if curl --noproxy '*' -fsS --max-time 2 "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

git reset --hard --quiet "$NEW_REV"

if [[ "$NEED_NPM_CI" == "1" ]]; then
  log "Installing production npm dependencies..."
  npm ci --omit=dev --no-audit --no-fund
fi

if restart_and_verify "$NEED_IMAGE_BUILD"; then
  log "Deploy succeeded: ${NEW_REV:0:8}"
  exit 0
fi

log "ERROR: Healthcheck failed after deploying ${NEW_REV:0:8}. Rolling back to ${OLD_REV:0:8}..."
cd "$APP_DIR"
git reset --hard --quiet "$OLD_REV"
if [[ "$NEED_NPM_CI" == "1" ]]; then
  npm ci --omit=dev --no-audit --no-fund
fi
restart_and_verify "$NEED_IMAGE_BUILD" || true
log "Rollback complete."
exit 1
