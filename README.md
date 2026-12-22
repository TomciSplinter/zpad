# zpad

The Ceremony launchpad: every launch opens 100 keys at one price in ZEC, one
key per wallet, 24 hours to fill. Filled launches go live with locked
liquidity; unfilled ones refund every key in full.

- `index.html` is the landing page. `app/` + `src/` is the app (Vite + React), served at `/app/`.
- `src/chain.ts` talks to the on-chain program directly; there is no server.
- `api/upload.ts` is a Vercel function that stores a new coin's image and metadata (Vercel Blob).
- `program/` is the Solana program and its tests. See `program/README.md`.

## Run locally

    npm install
    (cd program && cargo build-sbf --manifest-path programs/zpad/Cargo.toml)
    npm run localnet                 # terminal 1: local Solana node
    npm run localnet:setup           # test ZEC token + config
    VITE_RPC_URL=http://127.0.0.1:8899 npm run dev

`npx tsx scripts/chain-check.ts` runs both outcomes with no browser;
`npm run ui-check` clicks through the built site with a test wallet.

## Settings

`VITE_RPC_URL`: the Solana RPC the browser uses (a paid RPC on mainnet).

Unaudited. zpad is not affiliated with Electric Coin Co. or the Zcash Foundation.
