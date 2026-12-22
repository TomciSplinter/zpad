import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { sendIxs } from "../src/chain";

export const RPC_URL = process.env.RPC_URL ?? "http://127.0.0.1:8899";

export function loadKeypair(path: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}

export function loadOrCreateKeypair(path: string): Keypair {
  if (existsSync(path)) return loadKeypair(path);
  const kp = Keypair.generate();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify([...kp.secretKey]), { mode: 0o600 });
  return kp;
}

/** Local node only: top a wallet up to at least `sol`. */
export async function fund(connection: Connection, wallet: PublicKey, sol: number) {
  const have = await connection.getBalance(wallet);
  if (have >= sol * LAMPORTS_PER_SOL) return;
  const sig = await connection.requestAirdrop(wallet, sol * LAMPORTS_PER_SOL - have);
  const latest = await connection.getLatestBlockhash();
  await connection.confirmTransaction({ signature: sig, ...latest }, "confirmed");
}

/** Local node only: give a wallet test ZEC. `admin` is the test token's mint authority. */
export async function giveZec(connection: Connection, admin: Keypair, zec: PublicKey, to: PublicKey, amount: bigint) {
  const ata = getAssociatedTokenAddressSync(zec, to, true);
  await sendIxs(connection, admin, [
    createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, ata, to, zec),
    createMintToInstruction(zec, ata, admin.publicKey, amount),
  ]);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
