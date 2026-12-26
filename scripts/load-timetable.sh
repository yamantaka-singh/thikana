#!/bin/zsh
# Put new timetables on the live site: PDFs in, one question, done.
#
#   npm run timetable -- ~/timetables
#
# with one folder per block inside: ~/timetables/D2/*.pdf, ~/timetables/D3/*.pdf, ...
# Always give it the whole folder: the site then shows exactly these blocks. Nothing is live
# until you answer y. Needs poppler, and `npx wrangler login` once.
set -euo pipefail

(( $# )) || { print -u2 "usage: npm run timetable -- <timetable.pdf or folder>..."; exit 2 }
# npm runs this from the repo root; paths are relative to where the command was typed.
inputs=()
for path_ in "$@"; do
  [[ $path_ = /* ]] || path_="${INIT_CWD:-$PWD}/$path_"
  inputs+=("$path_")
done
cd "${0:A:h}/.."
# The project needs Node 24; Homebrew's comes before an older default one.
[[ -d /opt/homebrew/opt/node/bin ]] && PATH="/opt/homebrew/opt/node/bin:$PATH"

work=$(mktemp -d)
trap 'rm -rf "$work" .data-new' EXIT

python3 -I scripts/pdf-to-feed.py "${inputs[@]}" "$work/feed.json"
node scripts/import-feed.mjs "$work/feed.json" "$work/data" || {
  print -u2 "Nothing was published. If the drop is real (say, a new semester), run it again with ALLOW_SHRINK=1 in front."
  exit 1
}

read -r "answer?Publish this to the live site? [y/N] " || true
[[ $answer == [yY] ]] || { print "Nothing was published."; exit 0 }

# Copied whole first, then swapped, so an interrupted copy never leaves half a timetable.
cp -R "$work/data" .data-new
mv public/data "$work/old"
mv .data-new public/data
npm run deploy || {
  print -u2 "Not published. The new timetable is in public/data: run 'npm run deploy' to try again."
  exit 1
}
print "Published. Phones show it on their next launch."
print "Now save it in git: git add public/data && git commit -m 'data: new timetable'"
