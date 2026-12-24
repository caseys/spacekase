#!/usr/bin/env bash
# Compress hand-made part models for the game: assets/src/<part-id>.glb -> public/models/<part-id>.glb
#  - normal maps  -> KTX2 UASTC  (high quality)
#  - colour / ORM -> KTX2 ETC1S  (small)
#  - geometry     -> meshopt
# Needs: Node (gltf-transform runs via npx) and KTX-Software's `toktx` on PATH.
# Then set "model": "<part-id>.glb" in src/vessel/parts/<part-id>.json.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v toktx >/dev/null || { echo "toktx not found: install KTX-Software (https://github.com/KhronosGroup/KTX-Software) first."; exit 1; }
GT="npx --yes @gltf-transform/cli@4"
mkdir -p public/models
for src in assets/src/*.glb; do
  id=$(basename "$src" .glb); tmp=$(mktemp -d)
  $GT uastc "$src" "$tmp/a.glb" --slots "normalTexture" --level 2 --zstd 18
  $GT etc1s "$tmp/a.glb" "$tmp/b.glb" --slots "!normalTexture" --quality 255
  $GT meshopt "$tmp/b.glb" "public/models/$id.glb" --level medium
  echo "$id: $(du -h "public/models/$id.glb" | cut -f1)"
  rm -rf "$tmp"
done
