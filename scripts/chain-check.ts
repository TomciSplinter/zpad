// Runs both outcomes against a local node with no browser: a ceremony that
// fills and launches, and one that runs out of time and refunds.
//   DURATION_SECS=60 GRACE_SECS=60 npx tsx scripts/chain-check.ts
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID } from "@solana/spl-token";
import { Keypair } from "@solana/web3.js";
import assert from "node:assert/strict";
import { LAUNCH_COMPUTE_UNITS, refundOpen, sendIxs } from "../src/chain";
import { fund, giveZec, sleep } from "./lib";
import { defaultTerms, setupLocalnet } from "./setup-localnet";

const terms = { ...defaultTerms(), durationSecs: Number(process.env.DURATION_SECS ?? 60), graceSecs: Number(process.env.GRACE_SECS ?? 60) };
const { connection, zpad, admin, zec } = await setupLocalnet(terms);
const PRICE = 500_000n; // 0.005 ZEC
const ok = (m: string) => console.log("   ok ", m);

async function open(name: string) {
  const creator = Keypair.generate();
  await fund(connection, creator.publicKey, 2);
  const { ix, mint } = await zpad.createLaunch({ creator: creator.publicKey, name, symbol: "KEY", uri: "https://example.com/key.json", keyPrice: PRICE });
  await sendIxs(connection, creator, [ix], [mint]);
  return { creator, launch: (await zpad.launch(mint.publicKey))! };
}
async function buyers(count: number) {
  const list = Array.from({ length: count }, () => Keypair.generate());
  for (let i = 0; i < list.length; i += 20)
    await Promise.all(list.slice(i, i + 20).map(async (b) => { await fund(connection, b.publicKey, 1); await giveZec(connection, admin, zec, b.publicKey, PRICE); }));
  return list;
}

// 1. Fills and launches.
{
  const { launch } = await open("Filled Cat");
  const list = await buyers(terms.keys);
  for (let i = 0; i < list.length; i += 20)
    await Promise.all(list.slice(i, i + 20).map(async (b) => sendIxs(connection, b, [await zpad.takeKey(launch, b.publicKey)])));
  let l = (await zpad.launch(launch.mint))!;
  assert.equal(l.status, "filled");
  ok(`${l.keysTaken} keys taken, ceremony filled`);
  await sendIxs(connection, list[0], [await zpad.launchCoin(l, list[0].publicKey)], [], LAUNCH_COMPUTE_UNITS);
  l = (await zpad.launch(launch.mint))!;
  assert.equal(l.status, "launched");
  ok(`launched, pool ${l.pool.toBase58()}`);
  await sendIxs(connection, list[1], [await zpad.claim(l, list[1].publicKey, list[1].publicKey)]);
  const ata = getAssociatedTokenAddressSync(l.mint, list[1].publicKey, true, TOKEN_2022_PROGRAM_ID);
  const got = BigInt((await connection.getTokenAccountBalance(ata)).value.amount);
  assert.equal(got, terms.saleSupply / BigInt(terms.keys));
  ok(`a key claimed ${Number(got) / 1e6} coins`);
}

// 2. Runs out of time and refunds.
{
  const { creator, launch } = await open("Refund Cat");
  const list = await buyers(3);
  for (const b of list) await sendIxs(connection, b, [await zpad.takeKey(launch, b.publicKey)]);
  assert.equal(await zpad.quoteBalance(list[0].publicKey), 0n);
  while (!refundOpen((await zpad.launch(launch.mint))!, (await connection.getBlockTime(await connection.getSlot()))!)) await sleep(2000);
  const l = (await zpad.launch(launch.mint))!;
  for (const b of list) await sendIxs(connection, list[0], [await zpad.refund(l, list[0].publicKey, b.publicKey)]);
  for (const b of list) assert.equal(await zpad.quoteBalance(b.publicKey), PRICE);
  ok("3 keys refunded in full after the deadline");
  const before = await connection.getBalance(creator.publicKey);
  await sendIxs(connection, list[0], [await zpad.reclaimReserve(l, list[0].publicKey)]);
  assert.equal(BigInt((await connection.getBalance(creator.publicKey)) - before), terms.poolReserveLamports);
  ok("creator got the pool deposit back");
}
console.log("chain check passed");
