#!/usr/bin/env bash
# Runs the three analysis scripts on the synthetic repository and compares with expected/.
# Usage (from the artifact root): bash demo/run_demo.sh
set -euo pipefail
cd "$(dirname "$0")/.."
W="$(mktemp -d)"
bash demo/make_demo_repo.sh "$W/repo" > /dev/null
python3 scripts/mine_commits.py     "$W/repo" "$W/commits.csv"   > /dev/null
python3 scripts/snapshot_metrics.py "$W/repo" "$W/sites.csv"     > /dev/null
python3 scripts/exposure_metrics.py "$W/repo" "$W/exposure.csv"  > /dev/null
ok=1
for f in commits sites exposure; do
  if diff -q "$W/$f.csv" "demo/expected/$f.csv" > /dev/null; then echo "OK    $f.csv"; else echo "DIFF  $f.csv"; ok=0; fi
done
[ "$ok" = 1 ] && echo "All three outputs match demo/expected." || { echo "Outputs differ; see $W"; exit 1; }
