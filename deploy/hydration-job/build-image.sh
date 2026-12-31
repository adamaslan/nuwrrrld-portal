#!/usr/bin/env bash
# Build the hydration image without uploading the portal repo or .env*.
# Usage: PROJECT=... IMAGE=REGION-docker.pkg.dev/PROJECT/nwf-hydration/hydration-worker:TAG ./build-image.sh
# STAGE_ONLY=dir copies the build context there and stops, to inspect or run it.
set -euo pipefail

repo="$(cd "$(dirname "$0")/../.." && pwd)"
files=(
  deploy/hydration-job/Dockerfile
  deploy/hydration-job/package.json
  deploy/hydration-job/package-lock.json
  deploy/hydration-job/run.mjs
  deploy/hydration-job/cockroach-copy.mjs
  scripts/hydrate-local.mjs
  scripts/engine-bars.mjs
  scripts/engine-run.mjs
  scripts/engine-gate.mjs
  scripts/lib/hydrate-indicators.mjs
  scripts/lib/splits.mjs
  lib/shared/hydration-constants.mjs
  lib/shared/hydration-constants.json
)

if [ -n "${STAGE_ONLY:-}" ]; then
  context="$STAGE_ONLY"
else
  : "${PROJECT:?Set PROJECT to the GCP project ID}"
  : "${IMAGE:?Set IMAGE to the Artifact Registry image URL with a unique tag}"
  context="$(mktemp -d)"
  trap 'rm -rf "$context"' EXIT
fi

for file in "${files[@]}"; do
  mkdir -p "$context/$(dirname "$file")"
  cp "$repo/$file" "$context/$file"
done
[ -n "${STAGE_ONLY:-}" ] && exit 0

gcloud builds submit "$context" \
  --config "$repo/deploy/hydration-job/cloudbuild.yaml" \
  --substitutions "_IMAGE=$IMAGE" \
  --project "$PROJECT"
