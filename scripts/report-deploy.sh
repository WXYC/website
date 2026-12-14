#!/usr/bin/env bash
# Report a finished "Deploy to Cloudflare" run on main to a Better Stack
# heartbeat (WXYC/website#287).
#
#   BUILD_RESULT, DEPLOY_RESULT       needs.<job>.result: success | failure
#                                     | cancelled | skipped
#   BETTERSTACK_DEPLOY_HEARTBEAT_URL  the heartbeat's ping URL (a secret)
#
# Pings <url>/fail when either job failed and <url> when the site shipped.
# A cancelled or skipped run says nothing about the site, so it pings
# nothing. The heartbeat's period is set to just under a year, so it alerts
# on explicit failures and not on the irregular gaps between editor saves.
#
# A missing secret is a warning, not a failure, so the job cannot block a
# deploy on configuration alone. An unreachable heartbeat fails the job so
# the run shows red. The URL is never echoed.
set -euo pipefail

build="${BUILD_RESULT:-}"
deploy="${DEPLOY_RESULT:-}"
url="${BETTERSTACK_DEPLOY_HEARTBEAT_URL:-}"

if [[ "$build" == "failure" || "$deploy" == "failure" ]]; then
	outcome=fail
elif [[ "$build" == "success" && "$deploy" == "success" ]]; then
	outcome=success
else
	echo "build=$build deploy=$deploy: run did not finish, not reporting."
	exit 0
fi

if [[ -z "$url" ]]; then
	echo "::warning::BETTERSTACK_DEPLOY_HEARTBEAT_URL is not set; deploy $outcome not reported to Better Stack."
	exit 0
fi

url="${url%/}"
[[ "$outcome" == "fail" ]] && url="$url/fail"

echo "build=$build deploy=$deploy: reporting $outcome to Better Stack."
curl --fail --silent --show-error --retry 3 --max-time 10 --output /dev/null "$url"
