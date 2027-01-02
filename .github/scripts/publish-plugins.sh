#!/usr/bin/env bash
set -euo pipefail

# Only the signing process needs the private key. Do not pass it to gh.
signing_key=${PIXO_PLUGIN_SIGNING_KEY:-}
unset PIXO_PLUGIN_SIGNING_KEY

here=$(cd "$(dirname "$0")" && pwd)
plugin=${PLUGIN:?}
repo=${GITHUB_REPOSITORY:-Denxuan/Pixo}

read_tag() {
  node -e 'const fs=require("fs"); const value=JSON.parse(fs.readFileSync(0,"utf8")); if(!value.isPrerelease && value.tagName) process.stdout.write(String(value.tagName));'
}

mkdir -p previous
: > asset-names.txt
plugins_release_exists=0
view_err=$(mktemp)
if gh release view plugins --json assets > plugins-release.json 2>"$view_err"; then
  plugins_release_exists=1
  gh release download plugins -p plugins.json -D previous
  node -e 'const fs=require("fs"); const value=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); for (const asset of value.assets || []) if (asset && asset.name) console.log(asset.name);' plugins-release.json > asset-names.txt
elif grep -q "release not found" "$view_err"; then
  stable_err=$(mktemp)
  if stable_json=$(gh release view --json isPrerelease,tagName 2>"$stable_err"); then
    tag=$(printf '%s' "$stable_json" | read_tag)
    if [ -n "$tag" ]; then
      dl_err=$(mktemp)
      if gh release download "$tag" -p plugins.json -D previous 2>"$dl_err"; then
        :
      elif grep -q "not found in release" "$dl_err"; then
        :
      else
        cat "$dl_err" >&2
        exit 1
      fi
    fi
  elif grep -q "release not found" "$stable_err"; then
    :
  else
    cat "$stable_err" >&2
    exit 1
  fi
else
  cat "$view_err" >&2
  exit 1
fi

PIXO_PLUGIN_SIGNING_KEY="$signing_key" node "$here/package-plugins.mjs" release \
  --repo "$repo" \
  --plugin "$plugin" \
  --previous previous/plugins.json \
  --archives plugin-assets \
  --assets asset-names.txt \
  --out plugins.json \
  --upload-list upload.txt \
  --delete-list delete.txt

unset signing_key
upload=(plugins.json)
while IFS= read -r name; do
  [ -n "$name" ] || continue
  upload+=("plugin-assets/$name")
done < upload.txt

if [ "$plugins_release_exists" -eq 0 ]; then
  gh release create plugins "${upload[@]}" --prerelease --latest=false --title "Pixo plugins" --notes "Plugin packages for Pixo."
else
  gh release edit plugins --prerelease --latest=false --title "Pixo plugins"
  gh release upload plugins --clobber "${upload[@]}"
fi

while IFS= read -r name; do
  [ -n "$name" ] || continue
  if grep -Fxq -- "$name" asset-names.txt; then
    gh release delete-asset plugins "$name" --yes
  fi
done < delete.txt

copy_err=$(mktemp)
if copy_json=$(gh release view --json isPrerelease,tagName 2>"$copy_err"); then
  tag=$(printf '%s' "$copy_json" | read_tag)
  if [ -n "$tag" ]; then
    gh release upload "$tag" plugins.json --clobber
  fi
elif grep -q "release not found" "$copy_err"; then
  :
else
  cat "$copy_err" >&2
  exit 1
fi
