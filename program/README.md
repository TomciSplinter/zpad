# zpad program

The on-chain Ceremony program for zpad (Solana, Anchor 0.31.1).

Every launch opens 100 keys at one price, paid in a ZEC token. One key per
wallet. If every key is taken within 24 hours the coin launches: the ZEC
raised seeds a Raydium pool whose LP tokens are burned, and every key claims
the same share of the coin. If not, every key holder is refunded in full.

Status: not live. It was deployed to mainnet at `Dw4qKHmKvChfDSCKkK47JuKvL5NuSMoGsJrBzLRAdDRk` and closed on 2026-12-23; that address cannot be reused, so a new deploy needs a new program key. Not audited.
Keys are paid in bridged ZEC, mint `A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS`.
Mainnet only accepts SBPF v3 builds: `cargo-build-sbf --arch v3` with Solana 4.x tools.

## Instructions

| Instruction | Who | What it does |
|---|---|---|
| `initialize_config` | admin, once | Sets terms, fee wallet, pool fee tier and the ZEC token (fixed for good) |
| `update_config` | admin | Changes terms for future launches, fee wallet, pause, admin |
| `create_launch` | creator | Creates the coin, mints the fixed supply to escrow, destroys the mint key, opens 100 keys |
| `take_key` | buyer | Pays the key price in ZEC into escrow. One per wallet |
| `launch_coin` | anyone | After all keys are taken: creates the pool at the key price, burns the LP tokens |
| `claim` | anyone, for an owner | Sends a key's equal share of the coin to its owner |
| `refund` | anyone, for an owner | Full ZEC refund if the 24 hours ran out, or a filled launch was not launched in the grace window |
| `reclaim_reserve` | anyone, for the creator | Returns the creator's SOL pool deposit after a launch that did not happen |

## Build and test

    cargo build-sbf --manifest-path programs/zpad/Cargo.toml
    cargo test -p zpad-tests

The tests run the compiled program in LiteSVM against a real build of
Raydium CPMM (`tests/fixtures`). If your build output is elsewhere, point
`ZPAD_SO` at `zpad.so`.

## Known limits

- One key per wallet is not one key per person: one person can use many wallets.
- The ZEC token must be a plain SPL token. A token with transfer fees or
  hooks is not supported.
- Wrapped ZEC on Solana depends on its bridge or custodian.
