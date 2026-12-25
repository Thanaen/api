#!/usr/bin/env bash
# Vercel Ignored Build Step for this project.
#
# Configure in Vercel project settings:
#   Settings -> Git -> Ignored Build Step -> "Run my own command"
#   Command:  bash scripts/vercel-ignore-build.sh
#
# Exit codes (per Vercel docs):
#   1 -> build proceeds
#   0 -> build is skipped (no deployment, no Neon preview branch)
#
# The image is built only from the files that .dockerignore lets through, plus the
# Dockerfile. A diff that touches none of them can't change the deployed API.

set -euo pipefail

cd "$(dirname "$0")/.."

mapfile -t image_inputs < <(sed -n 's/^!//p' .dockerignore)

# Without this check, an empty list would only watch the three files below.
if [ "${#image_inputs[@]}" -eq 0 ]; then
  echo "✅ No image inputs found in .dockerignore — proceed with build."
  exit 1
fi

# Compare with the last successful deployment of this branch. The first push of a branch
# has none, so only its last commit is checked.
base="${VERCEL_GIT_PREVIOUS_SHA:-HEAD^}"

# Redeploying the same commit is deliberate, for example to apply new variables.
if [ "$base" = "$(git rev-parse HEAD)" ]; then
  echo "✅ Redeploying the same commit — proceed with build."
  exit 1
fi

# If git fails, for example because the clone is too shallow, build.
if git diff --quiet "$base" HEAD -- \
    Dockerfile .dockerignore vercel.json "${image_inputs[@]}"; then
  echo "🛑 Nothing that goes into the image changed — skipping build."
  exit 0
fi

echo "✅ Relevant changes detected — proceed with build."
exit 1
