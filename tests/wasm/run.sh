#!/usr/bin/env bash
# run.sh -- Test the backend on Miser's VM for a web worker, under Node.js: the real
# MISER-SYS:HOST-CALL and js/*.js, no browser. The environment names, as absolute paths,
#
#   MISER    a checkout of egao1980/miser, branch cl-stack, after
#            make JIT=0 FFI=0 release && make wasm wasm-worker   (Emscripten 4.0.20)
#   ASDF     Miser's port of asdf.lisp (build/libraries/miser-asdf/ after
#            sbcl --script tools/libraries.lisp there)
#   SYSTEMS  a directory with the sources of this system's dependencies
#   WORK     a directory for what the test builds
#
# The world is built on the wasm VM and saved twice: whole, and stripped to level 3.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
backend=$(cd "$here/../.." && pwd)
mkdir -p "$WORK/fasl"

wasm() { node "$MISER/build/miser.js" --control-stack-size 16 "$@"; }
logged() { "$@" > "$WORK/log.txt" 2>&1 || { tail -40 "$WORK/log.txt"; exit 1; }; }

if [[ ! -s "$WORK/asdf.tape" ]]; then
  logged wasm "$MISER/build/miser.mir" -e "(compile-file \"$ASDF\" :output-file \"$WORK/asdf.tape\")"
fi
logged wasm "$MISER/build/miser.mir" \
  -e "(push #p\"$MISER/build/modules/\" miser-ext:*module-directories*)" \
  -e "(defvar *systems* #p\"$SYSTEMS/\")" -e "(defvar *backend* #p\"$backend/\")" \
  -e "(defvar *fasls* #p\"$WORK/fasl/**/*.*\")" -l "$WORK/asdf.tape" -l "$here/world.lisp" \
  -e "(miser-exe:save-the-world \"$WORK/base.mir\" :exit t)"
for level in 0 3; do
  logged wasm "$WORK/base.mir" -e "(miser-exe:save-the-world \"$WORK/bridge-$level.mir\"
    :keep-functions '(bridge-world:start bridge-world:entry) :level $level :exit t)"
done
node "$here/run.js" "$MISER/build/miser-worker.js" "$WORK/bridge-0.mir" "$WORK/bridge-3.mir"
