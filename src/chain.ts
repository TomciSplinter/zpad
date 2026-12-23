// Everything the app (and the scripts) need to talk to the zpad program.
// No server: launches and keys are read straight from the chain.
import { AnchorProvider, Program, type Idl } from "@coral-xyz/anchor";
import BN from "bn.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
  getExtensionData,
  unpackMint,
} from "@solana/spl-token";
import { unpack as unpackMetadata } from "@solana/spl-token-metadata";
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SYSVAR_RENT_PUBKEY,
  SystemProgram,
  Transaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import idl from "./idl/zpad.json";

export const PROGRAM_ID = new PublicKey((idl as { address: string }).address);
export const RAYDIUM_CPMM = new PublicKey("CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C");
export const COIN_DECIMALS = 6;

export type Status = "open" | "filled" | "launched";

export interface Terms {
  keys: number;
  launchFeeBps: number;
  creationFeeLamports: bigint;
  poolReserveLamports: bigint;
  durationSecs: number;
  graceSecs: number;
  totalSupply: bigint;
  saleSupply: bigint;
  minKeyPrice: bigint;
  maxKeyPrice: bigint;
}

export interface Config {
  admin: PublicKey;
  feeRecipient: PublicKey;
  quoteMint: PublicKey;
  ammConfig: PublicKey;
  paused: boolean;
  terms: Terms;
}

export interface Launch {
  address: PublicKey;
  creator: PublicKey;
  mint: PublicKey;
  quoteMint: PublicKey;
  status: Status;
  terms: Terms;
  keyPrice: bigint;
  createdAt: number;
  deadline: number;
  filledAt: number;
  keysTaken: number;
  keysSettled: number;
  reserveReturned: boolean;
  pool: PublicKey;
  name: string;
  symbol: string;
  uri: string;
}

export interface Key {
  address: PublicKey;
  owner: PublicKey;
  launch: PublicKey;
  number: number;
}

const big = (v: BN) => BigInt(v.toString());
const pda = (seeds: (Buffer | Uint8Array)[], program = PROGRAM_ID) =>
  PublicKey.findProgramAddressSync(seeds, program)[0];
export const configPda = () => pda([Buffer.from("config")]);
export const launchPda = (mint: PublicKey) => pda([Buffer.from("launch"), mint.toBuffer()]);
export const escrowPda = (launch: PublicKey) => pda([Buffer.from("escrow"), launch.toBuffer()]);
export const keyPda = (launch: PublicKey, owner: PublicKey) =>
  pda([Buffer.from("position"), launch.toBuffer(), owner.toBuffer()]);

function termsFrom(t: any): Terms {
  return {
    keys: t.keys,
    launchFeeBps: t.launchFeeBps,
    creationFeeLamports: big(t.creationFeeLamports),
    poolReserveLamports: big(t.poolReserveLamports),
    durationSecs: Number(t.durationSecs),
    graceSecs: Number(t.graceSecs),
    totalSupply: big(t.totalSupply),
    saleSupply: big(t.saleSupply),
    minKeyPrice: big(t.minKeyPrice),
    maxKeyPrice: big(t.maxKeyPrice),
  };
}

export function termsToAnchor(t: Terms) {
  return {
    keys: t.keys,
    launchFeeBps: t.launchFeeBps,
    creationFeeLamports: new BN(t.creationFeeLamports.toString()),
    poolReserveLamports: new BN(t.poolReserveLamports.toString()),
    durationSecs: new BN(t.durationSecs),
    graceSecs: new BN(t.graceSecs),
    totalSupply: new BN(t.totalSupply.toString()),
    saleSupply: new BN(t.saleSupply.toString()),
    minKeyPrice: new BN(t.minKeyPrice.toString()),
    maxKeyPrice: new BN(t.maxKeyPrice.toString()),
  };
}

/** Refunds are open: the time ran out, or it filled but was never launched. */
export function refundOpen(l: Launch, now: number): boolean {
  if (l.status === "open") return now >= l.deadline;
  if (l.status === "filled") return now >= l.filledAt + l.terms.graceSecs;
  return false;
}

export class Zpad {
  readonly program: Program;
  private quoteInfo?: { mint: PublicKey; program: PublicKey; decimals: number };

  constructor(readonly connection: Connection) {
    const readOnly = {
      publicKey: PublicKey.default,
      signTransaction: async () => { throw new Error("read only"); },
      signAllTransactions: async () => { throw new Error("read only"); },
    };
    this.program = new Program(idl as Idl, new AnchorProvider(connection, readOnly as any, { commitment: "confirmed" }));
  }

  private get acc(): any {
    return this.program.account;
  }

  async config(): Promise<Config | null> {
    // A closed program leaves its accounts behind: check the program itself.
    const program = await this.connection.getAccountInfo(PROGRAM_ID);
    if (!program?.executable) return null;
    const c = await this.acc.config.fetchNullable(configPda());
    if (!c) return null;
    return {
      admin: c.admin,
      feeRecipient: c.feeRecipient,
      quoteMint: c.quoteMint,
      ammConfig: c.ammConfig,
      paused: c.paused,
      terms: termsFrom(c.terms),
    };
  }

  /** The ZEC token keys are paid in, with its token program and decimals. */
  async quote() {
    if (this.quoteInfo) return this.quoteInfo;
    const config = await this.config();
    if (!config) throw new Error("zpad is not set up on this network yet");
    const info = await this.connection.getAccountInfo(config.quoteMint);
    if (!info) throw new Error("ZEC token not found");
    const mint = unpackMint(config.quoteMint, info, info.owner);
    this.quoteInfo = { mint: config.quoteMint, program: info.owner, decimals: mint.decimals };
    return this.quoteInfo;
  }

  private async withMetadata(rows: { publicKey: PublicKey; account: any }[]): Promise<Launch[]> {
    const out: Launch[] = [];
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100);
      const mints = await this.connection.getMultipleAccountsInfo(chunk.map((r) => r.account.mint));
      chunk.forEach((r, j) => {
        let name = "", symbol = "", uri = "";
        try {
          const mint = unpackMint(r.account.mint, mints[j]!, TOKEN_2022_PROGRAM_ID);
          const data = getExtensionData(ExtensionType.TokenMetadata, mint.tlvData);
          if (data) ({ name, symbol, uri } = unpackMetadata(data));
        } catch {
          // A launch without readable metadata is still listed.
        }
        const a = r.account;
        out.push({
          address: r.publicKey,
          creator: a.creator,
          mint: a.mint,
          quoteMint: a.quoteMint,
          status: Object.keys(a.status)[0] as Status,
          terms: termsFrom(a.terms),
          keyPrice: big(a.keyPrice),
          createdAt: Number(a.createdAt),
          deadline: Number(a.deadline),
          filledAt: Number(a.filledAt),
          keysTaken: a.keysTaken,
          keysSettled: a.keysSettled,
          reserveReturned: a.reserveReturned,
          pool: a.pool,
          name,
          symbol,
          uri,
        });
      });
    }
    return out;
  }

  async launches(): Promise<Launch[]> {
    const rows = await this.acc.launch.all();
    return (await this.withMetadata(rows)).sort((a, b) => b.createdAt - a.createdAt);
  }

  async launch(mint: PublicKey): Promise<Launch | null> {
    const address = launchPda(mint);
    const account = await this.acc.launch.fetchNullable(address);
    return account ? (await this.withMetadata([{ publicKey: address, account }]))[0] : null;
  }

  async key(launch: PublicKey, owner: PublicKey): Promise<Key | null> {
    const address = keyPda(launch, owner);
    const k = await this.acc.position.fetchNullable(address);
    return k ? { address, owner: k.owner, launch: k.launch, number: k.number } : null;
  }

  /** Every key a wallet holds that is not yet claimed or refunded. */
  async keysOf(owner: PublicKey): Promise<Key[]> {
    const rows = await this.acc.position.all([{ memcmp: { offset: 8, bytes: owner.toBase58() } }]);
    return rows.map((r: any) => ({ address: r.publicKey, owner: r.account.owner, launch: r.account.launch, number: r.account.number }));
  }

  /** Open keys of one launch (holders who have not claimed or been refunded). */
  async keysIn(launch: PublicKey): Promise<Key[]> {
    const rows = await this.acc.position.all([{ memcmp: { offset: 40, bytes: launch.toBase58() } }]);
    return rows.map((r: any) => ({ address: r.publicKey, owner: r.account.owner, launch: r.account.launch, number: r.account.number }));
  }

  async quoteBalance(owner: PublicKey): Promise<bigint> {
    const q = await this.quote();
    const ata = getAssociatedTokenAddressSync(q.mint, owner, true, q.program);
    try {
      return BigInt((await this.connection.getTokenAccountBalance(ata)).value.amount);
    } catch {
      return 0n;
    }
  }

  // ------------------------------------------------------- instructions

  async initializeConfig(a: { admin: PublicKey; quoteMint: PublicKey; terms: Terms; feeRecipient: PublicKey; ammConfig: PublicKey }) {
    return this.program.methods
      .initializeConfig(termsToAnchor(a.terms), a.feeRecipient, a.ammConfig)
      .accountsStrict({ admin: a.admin, config: configPda(), quoteMint: a.quoteMint, systemProgram: SystemProgram.programId })
      .instruction();
  }

  async updateConfig(admin: PublicKey, u: { terms?: Terms; feeRecipient?: PublicKey; ammConfig?: PublicKey; paused?: boolean; admin?: PublicKey }) {
    return this.program.methods
      .updateConfig({
        terms: u.terms ? termsToAnchor(u.terms) : null,
        feeRecipient: u.feeRecipient ?? null,
        ammConfig: u.ammConfig ?? null,
        paused: u.paused ?? null,
        admin: u.admin ?? null,
      })
      .accountsStrict({ admin, config: configPda() })
      .instruction();
  }

  /** Returns the instruction and the new coin's keypair, which must also sign. */
  async createLaunch(a: { creator: PublicKey; name: string; symbol: string; uri: string; keyPrice: bigint }) {
    const config = await this.config();
    if (!config) throw new Error("zpad is not set up on this network yet");
    const q = await this.quote();
    const mint = Keypair.generate();
    const launch = launchPda(mint.publicKey);
    const escrow = escrowPda(launch);
    const ix = await this.program.methods
      .createLaunch(a.name, a.symbol, a.uri, new BN(a.keyPrice.toString()))
      .accountsStrict({
        creator: a.creator,
        config: configPda(),
        feeRecipient: config.feeRecipient,
        mint: mint.publicKey,
        launch,
        escrow,
        vault: getAssociatedTokenAddressSync(mint.publicKey, escrow, true, TOKEN_2022_PROGRAM_ID),
        quoteMint: q.mint,
        quoteVault: getAssociatedTokenAddressSync(q.mint, escrow, true, q.program),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        quoteTokenProgram: q.program,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
    return { ix, mint };
  }

  async takeKey(l: Launch, buyer: PublicKey) {
    const q = await this.quote();
    const escrow = escrowPda(l.address);
    return this.program.methods
      .takeKey()
      .accountsStrict({
        buyer,
        config: configPda(),
        launch: l.address,
        escrow,
        quoteMint: q.mint,
        buyerQuote: getAssociatedTokenAddressSync(q.mint, buyer, true, q.program),
        quoteVault: getAssociatedTokenAddressSync(q.mint, escrow, true, q.program),
        position: keyPda(l.address, buyer),
        quoteTokenProgram: q.program,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async refund(l: Launch, payer: PublicKey, owner: PublicKey) {
    const q = await this.quote();
    const escrow = escrowPda(l.address);
    return this.program.methods
      .refund()
      .accountsStrict({
        payer,
        owner,
        launch: l.address,
        escrow,
        quoteMint: q.mint,
        quoteVault: getAssociatedTokenAddressSync(q.mint, escrow, true, q.program),
        ownerQuote: getAssociatedTokenAddressSync(q.mint, owner, true, q.program),
        position: keyPda(l.address, owner),
        quoteTokenProgram: q.program,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async reclaimReserve(l: Launch, payer: PublicKey) {
    return this.program.methods
      .reclaimReserve()
      .accountsStrict({ payer, creator: l.creator, launch: l.address, escrow: escrowPda(l.address), systemProgram: SystemProgram.programId })
      .instruction();
  }

  poolAddress(mint: PublicKey, quoteMint: PublicKey, ammConfig: PublicKey) {
    const [m0, m1] = Buffer.compare(mint.toBuffer(), quoteMint.toBuffer()) < 0 ? [mint, quoteMint] : [quoteMint, mint];
    return pda([Buffer.from("pool"), ammConfig.toBuffer(), m0.toBuffer(), m1.toBuffer()], RAYDIUM_CPMM);
  }

  /** Launch a filled ceremony. Needs extra compute: send with `LAUNCH_COMPUTE_UNITS`. */
  async launchCoin(l: Launch, payer: PublicKey) {
    const config = await this.config();
    if (!config) throw new Error("zpad is not set up on this network yet");
    const q = await this.quote();
    const escrow = escrowPda(l.address);
    const pool = this.poolAddress(l.mint, q.mint, config.ammConfig);
    const ray = (seeds: Buffer[]) => pda(seeds, RAYDIUM_CPMM);
    const lpMint = ray([Buffer.from("pool_lp_mint"), pool.toBuffer()]);
    const ammInfo = await this.connection.getAccountInfo(config.ammConfig);
    if (!ammInfo) throw new Error("Pool fee tier not found");
    // The pool program's fee receiver: a fixed wrapped-SOL account.
    const createPoolFee = new PublicKey("DNXgeM9EiiaAbaWvwjHj9fQQLAX5ZsfHyvmYUNRAdNC8");
    return this.program.methods
      .launchCoin()
      .accountsStrict({
        payer,
        config: configPda(),
        feeRecipient: config.feeRecipient,
        feeQuote: getAssociatedTokenAddressSync(q.mint, config.feeRecipient, true, q.program),
        creator: l.creator,
        launch: l.address,
        escrow,
        mint: l.mint,
        quoteMint: q.mint,
        vault: getAssociatedTokenAddressSync(l.mint, escrow, true, TOKEN_2022_PROGRAM_ID),
        quoteVault: getAssociatedTokenAddressSync(q.mint, escrow, true, q.program),
        poolProgram: RAYDIUM_CPMM,
        ammConfig: config.ammConfig,
        poolAuthority: ray([Buffer.from("vault_and_lp_mint_auth_seed")]),
        poolState: pool,
        lpMint,
        escrowLp: getAssociatedTokenAddressSync(lpMint, escrow, true, TOKEN_PROGRAM_ID),
        poolVaultMint: ray([Buffer.from("pool_vault"), pool.toBuffer(), l.mint.toBuffer()]),
        poolVaultQuote: ray([Buffer.from("pool_vault"), pool.toBuffer(), q.mint.toBuffer()]),
        createPoolFee,
        observationState: ray([Buffer.from("observation"), pool.toBuffer()]),
        tokenProgram: TOKEN_PROGRAM_ID,
        token2022Program: TOKEN_2022_PROGRAM_ID,
        quoteTokenProgram: q.program,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .instruction();
  }

  async claim(l: Launch, payer: PublicKey, owner: PublicKey) {
    const escrow = escrowPda(l.address);
    return this.program.methods
      .claim()
      .accountsStrict({
        payer,
        owner,
        launch: l.address,
        escrow,
        mint: l.mint,
        vault: getAssociatedTokenAddressSync(l.mint, escrow, true, TOKEN_2022_PROGRAM_ID),
        ownerToken: getAssociatedTokenAddressSync(l.mint, owner, true, TOKEN_2022_PROGRAM_ID),
        position: keyPda(l.address, owner),
        tokenProgram: TOKEN_2022_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  /** Creates the payer's ZEC token account if it does not exist yet. */
  async ensureQuoteAccount(payer: PublicKey, owner: PublicKey) {
    const q = await this.quote();
    return createAssociatedTokenAccountIdempotentInstruction(
      payer,
      getAssociatedTokenAddressSync(q.mint, owner, true, q.program),
      owner,
      q.mint,
      q.program,
    );
  }
}

export const LAUNCH_COMPUTE_UNITS = 400_000;

/** Builds an unsigned transaction with a fresh blockhash. */
export async function buildTx(connection: Connection, payer: PublicKey, ixs: TransactionInstruction[], computeUnits?: number) {
  const tx = new Transaction();
  if (computeUnits) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }));
  tx.add(...ixs);
  tx.feePayer = payer;
  const latest = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash = latest.blockhash;
  return { tx, latest };
}

/** For scripts: sign with local keypairs, send and wait. */
export async function sendIxs(connection: Connection, payer: Keypair, ixs: TransactionInstruction[], extra: Keypair[] = [], computeUnits?: number) {
  const { tx, latest } = await buildTx(connection, payer.publicKey, ixs, computeUnits);
  tx.sign(payer, ...extra);
  const signature = await connection.sendRawTransaction(tx.serialize());
  const res = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
  if (res.value.err) throw new Error(`Transaction failed: ${JSON.stringify(res.value.err)} (${signature})`);
  return signature;
}

/** Turns a program error into words a person can act on. */
export function explain(e: unknown): string {
  const text = String((e as any)?.message ?? e) + " " + ((e as any)?.logs ?? []).join(" ");
  const errors = (idl as any).errors as { code: number; name: string; msg: string }[];
  const byName = errors.find((x) => text.includes(x.name));
  if (byName) return byName.msg;
  const hex = text.match(/custom program error: 0x([0-9a-f]+)/i);
  if (hex) {
    const hit = errors.find((x) => x.code === parseInt(hex[1], 16));
    if (hit) return hit.msg;
    if (parseInt(hex[1], 16) === 1) return "Not enough balance in your wallet for this.";
  }
  if (/User rejected|rejected the request/i.test(text)) return "You cancelled it in your wallet.";
  if (/insufficient (funds|lamports)/i.test(text)) return "Not enough balance in your wallet for this.";
  if (/already in use/i.test(text)) return "This wallet already holds a key in this ceremony.";
  return text.slice(0, 200);
}
