#!/bin/sh
# Bytery installer. Usage: curl -fsSL https://bytery.com/install.sh | sh
# Downloads Bytery into ./bytery (or $BYTERY_DIR), installs its packages and builds the web app.
# It changes nothing outside that folder and starts nothing.
set -eu

REPO="https://github.com/robertogalan/bytery-app.git"
DIR="${BYTERY_DIR:-bytery}"

say() { printf '%s\n' "$*"; }
die() { say "Bytery install stopped: $*" >&2; exit 1; }

command -v git >/dev/null 2>&1 || die "git is not installed. Get it from https://git-scm.com/downloads"
command -v node >/dev/null 2>&1 || die "Node.js is not installed. Get version 24 or newer from https://nodejs.org"
command -v npm >/dev/null 2>&1 || die "npm is not installed. It comes with Node.js from https://nodejs.org"
major=$(node -p 'process.versions.node.split(".")[0]')
[ "$major" -ge 24 ] || die "Node.js $(node -v) is too old. Bytery needs version 24 or newer."

if [ -d "$DIR/.git" ]; then
  say "Updating Bytery in $DIR"
  git -C "$DIR" pull --ff-only
elif [ -e "$DIR" ]; then
  die "$DIR already exists and is not a Bytery folder. Set BYTERY_DIR to another path."
else
  say "Downloading Bytery into $DIR"
  git clone --depth 1 "$REPO" "$DIR"
fi

cd "$DIR"
say "Installing packages"
npm install --no-fund --no-audit
say "Building the web app"
npm run build

say ""
say "Bytery is installed in $(pwd)."
if command -v claude >/dev/null 2>&1; then
  say "Start it:  cd $DIR && npm start"
else
  say "One thing is missing: Claude Code. Install it and sign in with your Claude subscription:"
  say "  npm i -g @anthropic-ai/claude-code && claude"
  say "Then start Bytery:  cd $DIR && npm start"
fi
say "Then open http://127.0.0.1:4400"
