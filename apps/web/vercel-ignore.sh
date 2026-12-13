#!/usr/bin/env bash
set -u

PREV_SHA="${VERCEL_GIT_PREVIOUS_SHA:-}"

# Always build if this branch has no prior successful Vercel deployment.
if [ -z "$PREV_SHA" ]; then
  echo "No previo\us Vercel deployment found. Proceeding with build."
  exit 1
fi

# Ensure the previous deployment commit is available in Vercel's shallow clone.
if ! git cat-file -e "${PREV_SHA}^{commit}" 2>/dev/null; then
  git fetch --depth=1 origin "$PREV_SHA" 2>/dev/null || {
    echo "Could not fetch previous deployment commit $PREV_SHA. Proceeding with build."
    exit 1
  }
fi

if git diff --quiet "$PREV_SHA" HEAD -- \
  . \
  ../../packages/contracts \
  ../../packages/config \
  ../../package.json \
  ../../pnpm-lock.yaml \
  ../../pnpm-workspace.yaml; then
  echo "No frontend or shared contract changes since $PREV_SHA. Skipping build."
  exit 0
fi

echo "Frontend or shared dependencies changed since $PREV_SHA. Proceeding with build."
exit 1
