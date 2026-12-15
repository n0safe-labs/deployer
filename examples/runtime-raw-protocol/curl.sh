#!/usr/bin/env sh
set -eu

: "${DEPLOYER_RUNTIME_SOCKET:=/run/deployer-runtime/runtime.sock}"
: "${DEPLOYER_RUNTIME_TOKEN:?DEPLOYER_RUNTIME_TOKEN is not set}"

echo "== meta =="
curl --silent --show-error --fail-with-body \
    --unix-socket "$DEPLOYER_RUNTIME_SOCKET" \
    -H "Authorization: Bearer $DEPLOYER_RUNTIME_TOKEN" \
    -H "Accept: application/json" \
    -H "X-Deployer-Runtime-Version: 1" \
    "http://deployer/api/v1/meta"

echo
echo "== whoami =="
curl --silent --show-error --fail-with-body \
    --unix-socket "$DEPLOYER_RUNTIME_SOCKET" \
    -H "Authorization: Bearer $DEPLOYER_RUNTIME_TOKEN" \
    -H "Accept: application/json" \
    -H "X-Deployer-Runtime-Version: 1" \
    "http://deployer/api/v1/meta/whoami"

echo
echo "== logs stream (follow=false) =="
curl --silent --show-error --no-buffer --fail-with-body \
    --unix-socket "$DEPLOYER_RUNTIME_SOCKET" \
    -H "Authorization: Bearer $DEPLOYER_RUNTIME_TOKEN" \
    -H "Accept: text/event-stream" \
    -H "X-Deployer-Runtime-Version: 1" \
    "http://deployer/api/v1/logs/stream?follow=false"

echo
