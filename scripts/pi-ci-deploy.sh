#!/usr/bin/env bash
# The forced command for the GitHub deploy key on the Pi.
# Deploy main, then start the scores job so that standings and the live
# projection use the new code. Do not wait for the scores job.
set -euo pipefail
"$(dirname "$0")/pi-deploy.sh"
sudo systemctl start --no-block winspool-scores
echo "==> winspool-scores started"
