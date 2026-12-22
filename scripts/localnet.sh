#!/usr/bin/env bash
# Local Solana node with zpad and a test build of Raydium's pool program.
# Needs the Solana CLI (solana-test-validator) on PATH.
#
#   npm run localnet            start the node (leave it running)
#   npm run localnet:setup      in another terminal: create the test ZEC token and config
set -euo pipefail
cd "$(dirname "$0")/.."
F=program/tests/fixtures
SO="${ZPAD_SO:-program/target/deploy/zpad.so}"
mkdir -p .localnet
exec solana-test-validator --reset --quiet --ledger .localnet/ledger --limit-ledger-size 50000000 \
  --bpf-program Dw4qKHmKvChfDSCKkK47JuKvL5NuSMoGsJrBzLRAdDRk "$SO" \
  --bpf-program CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C $F/raydium_cp_swap_localnet.so \
  --account So11111111111111111111111111111111111111112 $F/wsol-mint.json \
  --account DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8 $F/raydium-fee-receiver.json \
  "$@"
