#!/usr/bin/env bash
# Renders topology-light.svg and topology-dark.svg. Needs D2: brew install d2
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

render() { d2 --layout=elk --theme="$2" --pad=40 --bundle "$1.d2" "topology-$1.svg"; }
render light 0
render dark 200
