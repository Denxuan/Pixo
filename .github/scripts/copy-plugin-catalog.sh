#!/usr/bin/env bash
set -euo pipefail

dest=${1:?}
mkdir -p "$dest"

read_tag() {
  node -e 'const fs=require("fs"); const value=JSON.parse(fs.readFileSync(0,"utf8")); if(!value.isPrerelease && value.tagName) process.stdout.write(String(value.tagName));'
}

view_err=$(mktemp)
if gh release view plugins >/dev/null 2>"$view_err"; then
  gh release download plugins -p plugins.json -D "$dest"
  test -f "$dest/plugins.json"
elif grep -q "release not found" "$view_err"; then
  stable_err=$(mktemp)
  if stable_json=$(gh release view --json isPrerelease,tagName 2>"$stable_err"); then
    tag=$(printf '%s' "$stable_json" | read_tag)
    if [ -n "$tag" ]; then
      dl_err=$(mktemp)
      if gh release download "$tag" -p plugins.json -D "$dest" 2>"$dl_err"; then
        test -f "$dest/plugins.json"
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
