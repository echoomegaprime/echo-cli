#!/usr/bin/env bash
# Git Bash on QUENCH: bash scripts/swarm-hud/anvil_test.sh [all|hud|backend|trace]
# Tests only the committed HEAD. Private evidence stays on ANVIL; no deploy or live run.
set -euo pipefail
umask 077
mode=${1:-all}
case "$mode" in all|hud|backend|trace) ;; *) echo 'Expected all, hud, backend or trace' >&2; exit 2;; esac
if [[ ${2:-} != --on-anvil ]]; then
  cd "$(git rev-parse --show-toplevel)"
  sha=$(git rev-parse --verify 'HEAD^{commit}')
  [[ $sha =~ ^[0-9a-f]{40}$ ]] || exit 2
  if [[ -n $(git status --porcelain) ]]; then
    echo 'Commit or isolate pending work before testing HEAD.' >&2
    exit 2
  fi
  # Never reset or clean a shared build mirror. Use the pinned anvil SSH identity.
  opts=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o UpdateHostKeys=no -o ConnectTimeout=12)
  if [[ -n ${ANVIL_HOSTNAME:-} ]]; then
    [[ $ANVIL_HOSTNAME =~ ^[[:alnum:].:-]+$ ]] || exit 2
    opts+=(-o "HostName=$ANVIL_HOSTNAME")
  fi
  git archive --format=tar "$sha" | ssh "${opts[@]}" anvil "bash -c '
    set -euo pipefail
    umask 077
    [[ \$(hostname -s) == anvil && \$(id -un) == anvil ]]
    base=/home/anvil/prime-swarm-hud-24
    if [[ ! -e \$base ]]; then mkdir -m 700 \$base; fi
    [[ ! -L \$base && -O \$base && \$(stat -c %a \$base) == 700 ]]
    [[ \$(findmnt -no FSTYPE -T \$base) == ext4 ]]
    job=\$(mktemp -d \$base/$sha.XXXXXXXX)
    echo Evidence=\$job
    cd \$job
    dd of=source.tar bs=1M status=none
    [[ \$(git get-tar-commit-id < source.tar) == $sha ]]
    sha256sum source.tar
    mkdir source
    tar --no-same-owner -xf source.tar -C source
    cd source
    bash scripts/swarm-hud/anvil_test.sh $mode --on-anvil $sha 2>&1 | tee ../gates.log
  '"
  exit 0
fi

[[ $(hostname -s) == anvil && $(id -un) == anvil ]]
sha=${3:?missing revision}
[[ $sha =~ ^[0-9a-f]{40}$ && $(git get-tar-commit-id < ../source.tar) == "$sha" ]]
base=/home/anvil/prime-swarm-hud-24
[[ $(pwd -P) == "$base/$sha".????????/source ]]
# Use the installed toolchain without inheriting the shared home, configuration or temp paths.
toolpath=$(source /mnt/anvil_scratch/prime-build/env.sh && printf '%s' "$PATH")
export PATH="$toolpath"
[[ $(node --version) == v22.* ]]
export npm_config_cache="$base/npm-cache" PLAYWRIGHT_BROWSERS_PATH="$base/browsers"
export TMPDIR="$PWD/../tmp" XDG_CACHE_HOME="$PWD/../cache" XDG_CONFIG_HOME="$PWD/../config"
mkdir -m 700 "$TMPDIR" "$XDG_CACHE_HOME" "$XDG_CONFIG_HOME"
echo "ANVIL mode=$mode source=$sha node=$(node -v) npm=$(npm -v)"
if [[ $mode == all || $mode == trace ]]; then
  test -s services/echo-swarm-trace/test_trace.py
  python3 -m unittest discover -s services/echo-swarm-trace -p 'test*.py' -v
fi
if [[ $mode == all || $mode == backend ]]; then
  npm ci --no-audit --no-fund
  npm run lint
  node_modules/.bin/tsc -p . --noEmit
  npm run build
fi
if [[ $mode == all || $mode == hud ]]; then
  npm --prefix hud ci --no-audit --no-fund
  npm --prefix hud test
  npm --prefix hud run build
  assets=ui/echo-prime/swarm-assets
  for asset in index.html app.js app.css; do test -s "$assets/$asset"; done
  # Do not print matching lines: the match itself could contain sensitive material.
  if grep -rEiq '(-----BEGIN [A-Z ]*PRIVATE KEY|x-echo-api-key|gh[pousr]_[[:alnum:]]{30,}|sk-[[:alnum:]_-]{24,}|AIza[[:alnum:]_-]{35}|AKIA[A-Z0-9]{16}|bearer[[:space:]]+[[:alnum:]._-]{16,})' "$assets"; then
    echo 'Rejected sensitive HUD asset' >&2
    exit 1
  else
    [[ $? == 1 ]] || exit 1
  fi
  hud/node_modules/.bin/playwright install chromium
  export CHROME_PATH
  CHROME_PATH=$(cd hud && node --input-type=module -e 'import {chromium} from "playwright"; console.log(chromium.executablePath())')
  test -x "$CHROME_PATH"
  export HUD_EVIDENCE_DIR="$PWD/../browser-evidence"
  mkdir -m 700 "$HUD_EVIDENCE_DIR"
  npm --prefix hud run e2e
fi
if [[ $mode == all ]]; then
  npm test -- --maxWorkers=1 --reporter=dot
elif [[ $mode == backend ]]; then
  node_modules/.bin/vitest run --maxWorkers=1 tests/prime-swarm-hud
fi
echo "PASS ANVIL mode=$mode source=$sha"
