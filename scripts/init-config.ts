// One-time mainnet setup, run right after the program is deployed:
//   RPC_URL=... DEPLOYER=program/.mainnet/deployer.json OWNER=<wallet> npx tsx scripts/init-config.ts
// Creates the config with the deployer, then hands admin to OWNER.
// The ZEC token is fixed here for good.
import { Connection, PublicKey } from "@solana/web3.js";
import { RAYDIUM_CPMM, Zpad, sendIxs, type Terms } from "../src/chain";
import { loadKeypair } from "./lib";

const ZEC_MINT = new PublicKey(process.env.ZEC_MINT ?? "A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS"); // bridged ZEC, 8 decimals
const owner = new PublicKey(process.env.OWNER!);
const deployer = loadKeypair(process.env.DEPLOYER!);
const connection = new Connection(process.env.RPC_URL!, "confirmed");
const zpad = new Zpad(connection);

const terms: Terms = {
  keys: 100,
  launchFeeBps: 100, // 1% of a filled raise, in ZEC
  creationFeeLamports: 20_000_000n, // 0.02 SOL
  poolReserveLamports: 250_000_000n, // 0.25 SOL deposit; unused part is returned
  durationSecs: 24 * 3600,
  graceSecs: 24 * 3600,
  totalSupply: 1_000_000_000_000_000n, // 1B coins, 6 decimals
  saleSupply: 500_000_000_000_000n, // 5M per key
  minKeyPrice: 50_000n, // 0.0005 ZEC
  maxKeyPrice: 100_000_000n, // 1 ZEC
};

const [ammConfig] = PublicKey.findProgramAddressSync([Buffer.from("amm_config"), Buffer.from([0, 0])], RAYDIUM_CPMM);
const amm = await connection.getAccountInfo(ammConfig);
if (!amm || !amm.owner.equals(RAYDIUM_CPMM)) throw new Error("Raydium fee tier 0 not found");
if (amm.data[9] !== 0) throw new Error("Raydium fee tier 0 has pool creation disabled");
const mint = await connection.getParsedAccountInfo(ZEC_MINT);
const info = (mint.value?.data as any)?.parsed?.info;
if (!info || info.decimals !== 8) throw new Error("ZEC token not found or not 8 decimals");
console.log("ZEC token", ZEC_MINT.toBase58(), "owner program", mint.value!.owner.toBase58());
console.log("pool creation fee (lamports)", amm.data.readBigUInt64LE(36).toString());

if (await zpad.config()) throw new Error("Config already exists");
await sendIxs(connection, deployer, [
  await zpad.initializeConfig({ admin: deployer.publicKey, quoteMint: ZEC_MINT, terms, feeRecipient: owner, ammConfig }),
  await zpad.updateConfig(deployer.publicKey, { admin: owner }),
]);
const c = (await zpad.config())!;
console.log("config ready. admin", c.admin.toBase58(), "fee wallet", c.feeRecipient.toBase58(), "ZEC", c.quoteMint.toBase58());
