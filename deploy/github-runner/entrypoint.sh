#!/bin/sh
# 第一次:用 RUNNER_TOKEN(一小時有效的註冊碼)註冊,把註冊結果存到 state/;之後重啟直接沿用,不用新 token。
set -eu
cd /home/runner
STATE=/home/runner/state
FILES=".runner .credentials .credentials_rsaparams"

if [ -f "$STATE/.runner" ]; then
  for f in $FILES; do cp "$STATE/$f" "./$f"; done
else
  : "${RUNNER_TOKEN:?第一次啟動要 RUNNER_TOKEN(gh api -X POST repos/<repo>/actions/runners/registration-token)}"
  ./config.sh --unattended --replace \
    --url "$RUNNER_URL" --token "$RUNNER_TOKEN" \
    --name "${RUNNER_NAME:-ops}" --labels "${RUNNER_LABELS:-teams-deploy}" --work _work
  for f in $FILES; do cp "./$f" "$STATE/$f"; done
  chmod 600 "$STATE"/.credentials*
fi
exec ./run.sh