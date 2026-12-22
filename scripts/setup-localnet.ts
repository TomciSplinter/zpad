// Prepares a local node started with `npm run localnet`:
//  - creates and funds admin and fee wallets under .localnet/
//  - creates a test ZEC token (8 decimals, like the real one)
//  - creates a Raydium fee tier (the fixture build lets a local key do this)
//  - initializes zpad's config, or updates its terms if it already exists
//
// Terms can be overridden for quick tests, e.g. DURATION_SECS=60 GRACE_SECS=60
import { MINT_SIZE, TOKEN_PROGRAM_ID, createInitializeMint2Instruction } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { PROGRAM_ID, RAYDIUM_CPMM, Zpad, sendIxs, type Terms } from "../src/chain";
import { RPC_URL, fund, loadOrCreateKeypair } from "./lib";

const n = (name: string, fallback: number) => Number(process.env[name] ?? fallback);

export const defaultTerms = (): Terms => ({
  keys: n("KEYS", 100),
  launchFeeBps: n("LAUNCH_FEE_BPS", 100),
  creationFeeLamports: BigInt(n("CREATION_FEE_LAMPORTS", 20_000_000)),
  poolReserveLamports: BigInt(n("POOL_RESERVE_LAMPORTS", 250_000_000)),
  durationSecs: n("DURATION_SECS", 24 * 3600),
  graceSecs: n("GRACE_SECS", 24 * 3600),
  totalSupply: 1_000_000_000_000_000n,
  saleSupply: 500_000_000_000_000n,
  minKeyPrice: 50_000n, // 0.0005 ZEC
  maxKeyPrice: 100_000_000n, // 1 ZEC
});

export async function setupLocalnet(terms: Terms = defaultTerms()) {
  const connection = new Connection(RPC_URL, "confirmed");
  const zpad = new Zpad(connection);
  const admin = loadOrCreateKeypair(".localnet/admin.json");
  const fee = loadOrCreateKeypair(".localnet/fee.json");
  const zec = loadOrCreateKeypair(".localnet/zec-mint.json");
  await fund(connection, admin.publicKey, 100);
  await fund(connection, fee.publicKey, 1);

  if (!(await connection.getAccountInfo(zec.publicKey))) {
    await sendIxs(
      connection,
      admin,
      [
        SystemProgram.createAccount({
          fromPubkey: admin.publicKey,
          newAccountPubkey: zec.publicKey,
          lamports: await connection.getMinimumBalanceForRentExemption(MINT_SIZE),
          space: MINT_SIZE,
          programId: TOKEN_PROGRAM_ID,
        }),
        createInitializeMint2Instruction(zec.publicKey, 8, admin.publicKey, null),
      ],
      [zec],
    );
  }

  // Raydium fee tier 0 with mainnet-like values: 0.25% trade fee, 0.15 SOL per pool.
  const rayAdmin = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(readFileSync("program/tests/fixtures/raydium-localnet-admin.json", "utf8"))),
  );
  const [ammConfig] = PublicKey.findProgramAddressSync([Buffer.from("amm_config"), Buffer.from([0, 0])], RAYDIUM_CPMM);
  if (!(await connection.getAccountInfo(ammConfig))) {
    await fund(connection, rayAdmin.publicKey, 1);
    const data = Buffer.alloc(8 + 2 + 5 * 8);
    createHash("sha256").update("global:create_amm_config").digest().copy(data, 0, 0, 8);
    data.writeUInt16LE(0, 8);
    [2_500n, 120_000n, 40_000n, 150_000_000n, 0n].forEach((v, i) => data.writeBigUInt64LE(v, 10 + i * 8));
    await sendIxs(connection, rayAdmin, [
      new TransactionInstruction({
        programId: RAYDIUM_CPMM,
        keys: [
          { pubkey: rayAdmin.publicKey, isSigner: true, isWritable: true },
          { pubkey: ammConfig, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        data,
      }),
    ]);
  }

  if (!(await zpad.config())) {
    await sendIxs(connection, admin, [
      await zpad.initializeConfig({ admin: admin.publicKey, quoteMint: zec.publicKey, terms, feeRecipient: fee.publicKey, ammConfig }),
    ]);
  } else {
    await sendIxs(connection, admin, [await zpad.updateConfig(admin.publicKey, { terms, paused: false })]);
  }
  return { connection, zpad, admin, fee, zec: zec.publicKey, ammConfig };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const s = await setupLocalnet();
  console.log("program   ", PROGRAM_ID.toBase58());
  console.log("admin     ", s.admin.publicKey.toBase58(), "(.localnet/admin.json)");
  console.log("fee wallet", s.fee.publicKey.toBase58());
  console.log("test ZEC  ", s.zec.toBase58());
  console.log("config ready. Ceremonies run for", (await s.zpad.config())!.terms.durationSecs, "seconds.");
}
