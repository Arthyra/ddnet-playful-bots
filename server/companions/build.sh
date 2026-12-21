#!/usr/bin/env bash
# Build in a new disposable directory. Never change the source tree, installed
# game, configuration, map or service. Requires the TeeWare-compatible bam 0.4.
set -euo pipefail
src=$(cd -- "$1" && pwd)
kit=$(cd -- "$(dirname -- "$0")/.." && pwd)
out=$(mktemp -d "${TMPDIR:-/tmp}/teeware-build.XXXXXXXX")
echo "Build directory $out"
cd "$out"
cp -R "$src"/{src,datasrc,scripts,other,bam.lua,configure.lua} .
cp "$kit"/variables.h src/game/
cp "$kit"/WarioWare.{h,cpp} src/game/server/gamemodes/
cp "$kit"/{blockfight,hitenemy}.cpp src/game/server/gamemodes/microgames/
cp "$kit"/character.{h,cpp} src/game/server/entities/
cp "$kit"/companions/room_companions.{cpp,h} src/game/server/
for diff in "$kit"/{passball-pickup,monotonic-clock,companions/teeware}.patch; do
    # Older Windows checkouts can have mixed line endings.
    while read -r file; do
        sed -i 's/\r$//' "$file"
    done < <(sed -n 's|^--- a/\(src/[a-zA-Z0-9_./]*\)$|\1|p' "$diff")
    patch --batch --forward --fuzz=0 --no-backup-if-mismatch -p1 < "$diff"
done
mkdir .bin
ln -s "$(command -v python3)" .bin/python
PATH="$PWD/.bin:$PATH" "${BAM:-bam}" -j "${JOBS:-2}" server_release
test -x TeeWare
echo "$out/TeeWare"
