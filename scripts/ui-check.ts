// Clicks through the app in a real browser with a test wallet, against a
// local node:
//   npm run localnet                               (terminal 1)
//   VITE_RPC_URL=http://127.0.0.1:8899 npx vite build && npx vite preview --port 4173
//   DURATION_SECS=75 GRACE_SECS=75 npm run ui-check
// It opens a ceremony through the form, takes a key, launches and claims
// through the real buttons, then checks the refund path the same way.
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Keypair, Transaction } from "@solana/web3.js";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import puppeteer, { type Page } from "puppeteer-core";
import { sendIxs } from "../src/chain";
import { fund, giveZec, sleep } from "./lib";
import { defaultTerms, setupLocalnet } from "./setup-localnet";

const SITE = process.env.SITE_URL ?? "http://127.0.0.1:4173";
const SHOTS = ".localnet/ui-check";
mkdirSync(SHOTS, { recursive: true });
const ok = (m: string) => console.log("   ok ", m);
const terms = { ...defaultTerms(), durationSecs: Number(process.env.DURATION_SECS ?? 75), graceSecs: Number(process.env.GRACE_SECS ?? 75) };
const { connection, zpad, admin, zec } = await setupLocalnet(terms);
const PRICE = 1_000_000n; // 0.01 ZEC

const wallet = Keypair.generate();
await fund(connection, wallet.publicKey, 5);
await giveZec(connection, admin, zec, wallet.publicKey, 3n * PRICE);
// 99 other wallets, funded up front so the fill is quick.
const others = Array.from({ length: terms.keys - 1 }, () => Keypair.generate());
for (let i = 0; i < others.length; i += 25)
  await Promise.all(others.slice(i, i + 25).map(async (b) => { await fund(connection, b.publicKey, 1); await giveZec(connection, admin, zec, b.publicKey, PRICE); }));

const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu"] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 950 });
const errors: string[] = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && !/favicon|Failed to load resource/.test(m.text()) && errors.push(m.text()));
await page.evaluateOnNewDocument("globalThis.__name = (fn) => fn;");
// The wallet signs in this process; the page only ever sees signed bytes.
await page.exposeFunction("__sign", (bytes: number[]) => {
  const tx = Transaction.from(Buffer.from(bytes));
  tx.partialSign(wallet);
  return [...tx.serialize({ requireAllSignatures: false })];
});
await page.evaluateOnNewDocument((address: string) => {
  const publicKey = { toBase58: () => address, toString: () => address };
  (window as any).solana = {
    isPhantom: true,
    publicKey,
    connect: async () => ({ publicKey }),
    disconnect: async () => {},
    on: () => {},
    signTransaction: async (tx: any) => {
      const out = await (window as any).__sign([...tx.serialize({ requireAllSignatures: false, verifySignatures: false })]);
      return tx.constructor.from(Uint8Array.from(out));
    },
  };
}, wallet.publicKey.toBase58());

async function click(p: Page, text: string) {
  await p.waitForFunction((t: string) => [...document.querySelectorAll("button,a")].some((b) => b.textContent!.includes(t) && !(b as HTMLButtonElement).disabled), { timeout: 30_000 }, text);
  await p.evaluate((t: string) => ([...document.querySelectorAll("button,a")].find((b) => b.textContent!.includes(t)) as HTMLElement).click(), text);
}
const seen = (p: Page, text: string, timeout = 30_000) => p.waitForFunction((t: string) => document.body.innerText.includes(t), { timeout }, text);
const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${name}.jpg`, type: "jpeg", quality: 80 });

// --- open a ceremony through the form
await page.goto(`${SITE}/app/#/new`, { waitUntil: "networkidle0" });
await seen(page, wallet.publicKey.toBase58().slice(0, 4)); // the test wallet connects by itself, like a trusted wallet
await page.type("input[name=name]", "Key Cat");
await page.type("input[name=symbol]", "KCAT");
await (await page.$("input[name=image]"))!.uploadFile("logo.png");
await page.type("textarea[name=about]", "A test coin.");
await page.type("input[name=price]", "0.01");
await seen(page, "1 ZEC");
await shot("1-form");
await click(page, "Open the ceremony");
await page.waitForFunction(() => location.hash.startsWith("#/c/"), { timeout: 30_000 });
const mint = await page.evaluate(() => location.hash.split("/")[2]);
let l = (await zpad.launches()).find((x) => x.mint.toBase58() === mint)!;
assert.equal(l.name, "Key Cat");
assert.equal(l.keyPrice, PRICE);
ok("opened a ceremony from the form");

// --- take a key
await click(page, "Take a key for 0.01 ZEC");
await seen(page, "You hold key #1");
assert.equal(await zpad.quoteBalance(wallet.publicKey), 2n * PRICE);
await shot("2-key-taken");
ok("took key #1 with the button; 0.01 ZEC left the wallet");

// --- the other 99 wallets take theirs
for (let i = 0; i < others.length; i += 25)
  await Promise.all(others.slice(i, i + 25).map(async (b) => sendIxs(connection, b, [await zpad.takeKey(l, b.publicKey)])));
await seen(page, "Every key is taken");
await shot("3-filled");
await click(page, "Launch the coin");
await seen(page, "Claim 5,000,000 KCAT", 60_000);
l = (await zpad.launch(l.mint))!;
assert.equal(l.status, "launched");
await shot("4-launched");
ok("ceremony filled; launched the coin with the button");
await click(page, "Claim 5,000,000 KCAT");
await seen(page, "The coin is live");
const ata = getAssociatedTokenAddressSync(l.mint, wallet.publicKey, true, TOKEN_2022_PROGRAM_ID);
assert.equal((await connection.getTokenAccountBalance(ata)).value.amount, "5000000000000");
ok("claimed 5,000,000 coins with the button");

// --- a ceremony that does not fill: refund and deposit back
const { ix, mint: mint2 } = await zpad.createLaunch({ creator: wallet.publicKey, name: "Late Cat", symbol: "LATE", uri: "https://example.com/x.json", keyPrice: PRICE });
await sendIxs(connection, wallet, [ix], [mint2]);
await page.goto(`${SITE}/app/#/c/${mint2.publicKey.toBase58()}`, { waitUntil: "networkidle0" });
await page.reload({ waitUntil: "networkidle0" });
await click(page, "Take a key for 0.01 ZEC");
await seen(page, "You hold key #1");
const before = await zpad.quoteBalance(wallet.publicKey);
await seen(page, "Every key is refunded in full", (terms.durationSecs + 30) * 1000);
await shot("5-refund");
const l2 = (await zpad.launch(mint2.publicKey))!;
// A local node's clock can lag; press again if the chain said "not yet".
for (let i = 0; i < 40 && (await zpad.key(l2.address, wallet.publicKey)); i++) {
  if (i % 8 === 0) await click(page, "Refund 0.01 ZEC");
  await sleep(1000);
}
assert.equal((await zpad.quoteBalance(wallet.publicKey)) - before, PRICE);
ok("unfilled ceremony: refunded 0.01 ZEC with the button");
const solBefore = await connection.getBalance(wallet.publicKey);
await click(page, "deposit back");
for (let i = 0; i < 30 && !(await zpad.launch(mint2.publicKey))!.reserveReturned; i++) await sleep(1000);
await sleep(1000);
assert.ok((await connection.getBalance(wallet.publicKey)) - solBefore > 240_000_000);
ok("got the pool deposit back with the button");

// --- list and my keys pages render
await page.goto(`${SITE}/app/#/`, { waitUntil: "networkidle0" });
await page.reload({ waitUntil: "networkidle0" });
await seen(page, "Key Cat");
await shot("6-list");
await page.setViewport({ width: 390, height: 844 });
await page.goto(`${SITE}/app/#/c/${mint}`, { waitUntil: "networkidle0" });
await sleep(1500);
await shot("7-mobile");
await browser.close();
assert.deepEqual(errors, []);
console.log("ui check passed");
