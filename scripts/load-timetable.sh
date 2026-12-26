#!/bin/zsh
# Put new timetables on the live site: PDFs in, one question, done.
#
#   npm run timetable -- ~/timetables              every PDF in the folder
#   npm run timetable -- cse.pdf ait.pdf           or name them, one per department
#
# Give it ALL current PDFs each time: the site then shows exactly these. Nothing is live
# until you answer y. Needs poppler, and `npx wrangler@4 login` once.
set -euo pipefail

export SITE_URL=https://thikana.yamantakasingh.workers.dev
NAMESPACE=(--namespace-id 253087bf42b542e0a0f96cccaa86ba6a --remote)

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
trap 'rm -rf "$work"; rm -f kv-bulk.json kv-delete.json' EXIT

python3 -I scripts/pdf-to-feed.py "${inputs[@]}" "$work/feed.json"
FEED_FILE="$work/feed.json" npm run --silent sync:kv || {
  print -u2 "Nothing was published. If the drop is real (say, a new semester), run it again with ALLOW_SHRINK=1 in front."
  exit 1
}
removed=$(<kv-delete.json)
[[ $removed == '[]' ]] || print "These blocks will be REMOVED from the site: $removed"

read -r "answer?Publish this to the live site? [y/N] " || true
[[ $answer == [yY] ]] || { print "Nothing was published."; exit 0 }

npx --yes wrangler@4 kv bulk put kv-bulk.json $NAMESPACE
[[ $removed == '[]' ]] || npx --yes wrangler@4 kv bulk delete kv-delete.json $NAMESPACE --force
print "Published. Phones show it on their next launch, within a minute or two."
