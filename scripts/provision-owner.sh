#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
read -r -p "Owner email: " owner_email
read -r -s -p "Initial password: " owner_password
echo
printf '%s\n%s\n' "$owner_email" "$owner_password" | node --experimental-strip-types scripts/provision-owner.mjs "$@"
