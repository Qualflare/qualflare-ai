#!/usr/bin/env bash
# Usage: bash scripts/release.sh <new-version>
# Example: bash scripts/release.sh 0.11.0
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

NEW_VERSION="${1:-}"
if [[ -z "$NEW_VERSION" ]]; then
  echo "Usage: bash scripts/release.sh <new-version>" >&2
  exit 1
fi

if ! [[ "$NEW_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Error: version must be semver (e.g. 0.11.0)" >&2
  exit 1
fi

# Public repo: the release commit and tag are always qfroot's, whatever git config says.
QFROOT=(-c user.name=qfroot -c user.email=336645545+qfroot@users.noreply.github.com)

echo "==> Checking branch, working tree, origin/main, tag and version order..."
# Plain assignments, so set -e stops the release if any git command fails.
git fetch origin main
CURRENT="$(node -p "require('./package.json').version")"
BRANCH="$(git rev-parse --abbrev-ref HEAD)"
STATUS="$(git status --porcelain)"
HEAD_SHA="$(git rev-parse HEAD)"
ORIGIN_SHA="$(git rev-parse origin/main)"
TAG_SHA="$(git rev-parse -q --verify "refs/tags/v$NEW_VERSION" || true)"
node scripts/release-guards.mjs check \
  --version="$NEW_VERSION" --current="$CURRENT" --branch="$BRANCH" --status="$STATUS" \
  --head="$HEAD_SHA" --origin-main="$ORIGIN_SHA" --tag="$TAG_SHA"

echo "==> Validating framework slugs..."
bash scripts/check-slugs.sh

echo "==> Validating manifests..."
node scripts/validate-manifests.mjs

echo "==> Checking skills..."
node scripts/check-skills.mjs

echo "==> Running tests..."
npm test

echo "==> Bumping version in .claude-plugin/plugin.json to $NEW_VERSION..."
node -e "
const fs = require('fs');
const p = '.claude-plugin/plugin.json';
const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
obj.version = process.argv[1];
fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
" "$NEW_VERSION"

echo "==> Bumping version in .claude-plugin/marketplace.json to $NEW_VERSION..."
node -e "
const fs = require('fs');
const p = '.claude-plugin/marketplace.json';
const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
obj.plugins[0].version = process.argv[1];
fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
" "$NEW_VERSION"

echo "==> Bumping version in package.json to $NEW_VERSION..."
node -e "
const fs = require('fs');
const p = 'package.json';
const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
obj.version = process.argv[1];
fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\\n');
" "$NEW_VERSION"

echo "==> Bumping install pins in README.md and .claude-plugin/marketplace.json to v$NEW_VERSION..."
node scripts/release-guards.mjs bump-pins "$NEW_VERSION" README.md .claude-plugin/marketplace.json

echo "==> Re-validating manifests after the bump..."
node scripts/validate-manifests.mjs

echo "==> Staging changed files..."
git add .claude-plugin/plugin.json .claude-plugin/marketplace.json package.json README.md

echo "==> Committing release as qfroot..."
git "${QFROOT[@]}" commit -m "chore: release v$NEW_VERSION"

echo "==> Tagging v$NEW_VERSION (annotated, as qfroot)..."
git "${QFROOT[@]}" tag -a "v$NEW_VERSION" -m "v$NEW_VERSION"

echo ""
echo "Release v$NEW_VERSION ready."
echo "Push with: git push && git push --tags"
