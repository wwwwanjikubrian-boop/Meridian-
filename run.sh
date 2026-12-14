#!/usr/bin/env sh
set -eu
if ! command -v node >/dev/null 2>&1; then
  echo 'Node.js 22+ is required.' >&2
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo 'npm 10+ is required.' >&2
  exit 1
fi
node -e "const v=process.versions.node.split('.').map(Number); if(v[0]<22) { console.error('Node.js 22+ is required.'); process.exit(1); }"
if [ ! -d node_modules ]; then
  echo 'Installing dependencies...'
  npm install
fi
exec npm run start
