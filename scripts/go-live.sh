#!/usr/bin/env bash
# Deploys zpad to mainnet and sets it up. Needs about 3 SOL in the deployer
# wallet (about half is only held while the deploy runs and stays in it).
#   RPC_URL=<mainnet rpc> OWNER=<wallet that becomes admin, fee wallet and upgrade authority> bash scripts/go-live.sh
set -euo pipefail
cd "$(dirname "$0")/.."
: "${RPC_URL:?}" "${OWNER:?}"
DEPLOYER=program/.mainnet/deployer.json
# Mainnet only accepts SBPF v3: build with Solana 4.x tools,
#   cargo-build-sbf --arch v3 --manifest-path program/programs/zpad/Cargo.toml
SO="${ZPAD_SO:-program/target/deploy/zpad.so}"
solana program deploy "$SO" --program-id program/.keys/program.json \
  --keypair "$DEPLOYER" --fee-payer "$DEPLOYER" -u "$RPC_URL" --buffer program/.mainnet/buffer.json --use-rpc --with-compute-unit-price 20000 --max-sign-attempts 50
RPC_URL="$RPC_URL" DEPLOYER="$DEPLOYER" OWNER="$OWNER" npx tsx scripts/init-config.ts
solana program set-upgrade-authority Dw4qKHmKvChfDSCKkK47JuKvL5NuSMoGsJrBzLRAdDRk \
  --new-upgrade-authority "$OWNER" --skip-new-upgrade-authority-signer-check \
  --keypair "$DEPLOYER" -u "$RPC_URL"
solana program show Dw4qKHmKvChfDSCKkK47JuKvL5NuSMoGsJrBzLRAdDRk -u "$RPC_URL" --keypair "$DEPLOYER"
