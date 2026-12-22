import { Connection, PublicKey, type Keypair, type Transaction, type TransactionInstruction } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { COIN_DECIMALS, LAUNCH_COMPUTE_UNITS, Zpad, buildTx, explain, refundOpen, type Config, type Key, type Launch } from "./chain";
import "./styles.css";

const RPC_URL = import.meta.env.VITE_RPC_URL ?? "http://127.0.0.1:8899";
const LOCAL = /127\.0\.0\.1|localhost/.test(RPC_URL);
const connection = new Connection(RPC_URL, "confirmed");
const zpad = new Zpad(connection);
const ZEC_DECIMALS = 8;

// ------------------------------------------------------------- formatting

function amount(units: bigint, decimals: number, max = 6): string {
  const s = units.toString().padStart(decimals + 1, "0");
  const whole = s.slice(0, -decimals) || "0";
  const frac = s.slice(-decimals).slice(0, max).replace(/0+$/, "");
  return Number(whole).toLocaleString("en-US") + (frac ? "." + frac : "");
}
const zec = (units: bigint) => amount(units, ZEC_DECIMALS) + " ZEC";
const sol = (lamports: bigint) => amount(lamports, 9, 3) + " SOL";
const short = (k: PublicKey) => k.toBase58().slice(0, 4) + "…" + k.toBase58().slice(-4);

function timeLeft(secs: number): string {
  if (secs <= 0) return "0s";
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), s = secs % 60;
  return h > 0 ? `${h}h ${m}m` : m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function span(secs: number): string {
  if (secs >= 3600) return `${Math.round(secs / 3600)} hours`;
  return secs >= 60 ? `${Math.round(secs / 60)} minutes` : `${secs} seconds`;
}

function parseUnits(text: string, decimals: number): bigint | null {
  if (!/^\d*\.?\d*$/.test(text.trim()) || !/\d/.test(text)) return null;
  const [w, f = ""] = text.trim().split(".");
  if (f.length > decimals) return null;
  return BigInt(w || "0") * 10n ** BigInt(decimals) + BigInt(f.padEnd(decimals, "0") || "0");
}

type Phase = "open" | "filled" | "launched" | "failed";
function phaseOf(l: Launch, now: number): Phase {
  if (l.status === "launched") return "launched";
  if (refundOpen(l, now)) return "failed";
  return l.status;
}
const PHASE_LABEL: Record<Phase, string> = { open: "Open", filled: "Filled", launched: "Launched", failed: "Refunding" };

// ----------------------------------------------------------------- wallet

interface Provider {
  publicKey?: PublicKey | null;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<{ publicKey: PublicKey }>;
  disconnect(): Promise<void>;
  signTransaction(tx: Transaction): Promise<Transaction>;
  on?(event: string, cb: (arg?: any) => void): void;
}
function findProvider(): Provider | null {
  const w = window as any;
  return w.phantom?.solana ?? w.solflare ?? w.backpack ?? w.solana ?? null;
}

function useWallet() {
  const [address, setAddress] = useState<PublicKey | null>(null);
  useEffect(() => {
    const p = findProvider();
    if (!p) return;
    p.connect({ onlyIfTrusted: true }).then((r) => setAddress(new PublicKey(r.publicKey.toBase58()))).catch(() => {});
    p.on?.("accountChanged", (k?: PublicKey | null) => setAddress(k ? new PublicKey(k.toBase58()) : null));
    p.on?.("disconnect", () => setAddress(null));
  }, []);
  const connect = useCallback(async () => {
    const p = findProvider();
    if (!p) {
      // On a phone: open this page inside Phantom's browser.
      window.open(`https://phantom.app/ul/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`, "_blank");
      return;
    }
    const r = await p.connect();
    setAddress(new PublicKey(r.publicKey.toBase58()));
  }, []);
  const disconnect = useCallback(async () => {
    await findProvider()?.disconnect().catch(() => {});
    setAddress(null);
  }, []);
  const send = useCallback(
    async (ixs: TransactionInstruction[], extra: Keypair[] = [], computeUnits?: number) => {
      const p = findProvider();
      if (!p || !address) throw new Error("Connect your wallet first.");
      const { tx, latest } = await buildTx(connection, address, ixs, computeUnits);
      // The wallet signs first; the new coin's own key signs after it.
      const signed = await p.signTransaction(tx);
      if (extra.length) signed.partialSign(...extra);
      const signature = await connection.sendRawTransaction(signed.serialize());
      const res = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
      if (res.value.err) throw new Error(`Transaction failed: ${JSON.stringify(res.value.err)}`);
      return signature;
    },
    [address],
  );
  return { address, connect, disconnect, send };
}
type Wallet = ReturnType<typeof useWallet>;

// ------------------------------------------------------------------ hooks

function useNow() {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => { setHash(location.hash); window.scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash.replace(/^#\/?/, "").split("/").filter(Boolean);
}

/** Loads something from the chain and keeps it fresh. */
function useChain<T>(load: () => Promise<T>, deps: unknown[], everyMs = 10_000) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const run = () => load().then((d) => live && (setData(d), setError(""))).catch((e) => live && setError(explain(e)));
    run();
    const t = setInterval(run, everyMs);
    return () => { live = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { data, error, reload: () => setTick((n) => n + 1) };
}

const imageCache = new Map<string, Promise<string>>();
function useImage(uri: string) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!uri || !uri.startsWith("https://")) return;
    if (!imageCache.has(uri))
      imageCache.set(uri, fetch(uri).then((r) => r.json()).then((j) => (typeof j.image === "string" && j.image.startsWith("https://") ? j.image : "")).catch(() => ""));
    imageCache.get(uri)!.then(setSrc);
  }, [uri]);
  return src;
}

// ------------------------------------------------------------- components

function Coin({ l }: { l: Launch }) {
  const img = useImage(l.uri);
  return (
    <div className="coin">
      {img ? <img src={img} alt="" /> : <div className="noimg" />}
      <div>
        <b>{l.name || "Unnamed coin"}</b>
        <span>{l.symbol}</span>
      </div>
    </div>
  );
}

function PhaseTag({ phase }: { phase: Phase }) {
  return <span className={"tag" + (phase === "open" || phase === "filled" ? " live" : phase === "failed" ? " bad" : "")}>{PHASE_LABEL[phase]}</span>;
}

function Ring({ total, taken, mine }: { total: number; taken: number; mine?: number }) {
  const marks = [];
  for (let i = 0; i < total; i++) {
    const a = (i / total) * 360;
    const on = i < taken;
    marks.push(
      <rect key={i} x={-4.5} y={-196} width={9} height={30} rx={4.5} transform={`rotate(${a})`}
        fill={mine === i + 1 ? "#ffffff" : on ? "#ffe100" : "#2e2b17"} />,
    );
  }
  return (
    <svg viewBox="-210 -210 420 420" role="img" aria-label={`${taken} of ${total} keys taken`}>
      {marks}
      <text className="count" textAnchor="middle" y="12">{taken}</text>
      <text className="of" textAnchor="middle" y="42">of {total} keys taken</text>
    </svg>
  );
}

function Action({ label, run, disabled, ghost }: { label: string; run: () => Promise<unknown>; disabled?: boolean; ghost?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="stack">
      <button className={"btn" + (ghost ? " ghost" : "")} disabled={disabled || busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try { await run(); } catch (e) { setError(explain(e)); }
          setBusy(false);
        }}>
        {busy ? "Waiting for your wallet…" : label}
      </button>
      {error && <div className="note err" role="alert">{error}</div>}
    </div>
  );
}

// ------------------------------------------------------------------ pages

function Home() {
  const now = useNow();
  const { data, error } = useChain(() => zpad.launches(), []);
  const { data: config } = useChain(() => zpad.config(), [], 60_000);
  if (config === null)
    return <div className="empty"><h1>Opening soon</h1><p style={{ marginTop: 10 }}>zpad is not live on Solana yet. Ceremonies will appear here when it opens.</p></div>;
  return (
    <>
      <div className="head">
        <div>
          <h1>Ceremonies</h1>
          <p>100 keys each. One price. 24 hours to fill.</p>
        </div>
        <a className="btn" href="#/new">Open a ceremony</a>
      </div>
      {error && <div className="note err">{error}</div>}
      {!data && !error && <p className="muted">Loading from the chain…</p>}
      {data && data.length === 0 && (
        <div className="empty">
          <p>No ceremonies yet. The first one is yours to open.</p>
          <a className="btn" href="#/new">Open a ceremony</a>
        </div>
      )}
      <div className="grid">
        {data?.map((l) => {
          const phase = phaseOf(l, now);
          return (
            <a className="card" key={l.address.toBase58()} href={`#/c/${l.mint.toBase58()}`}>
              <Coin l={l} />
              <div className="bar"><i style={{ width: `${(l.keysTaken / l.terms.keys) * 100}%` }} /></div>
              <div className="row"><span>{l.keysTaken} of {l.terms.keys} keys</span><PhaseTag phase={phase} /></div>
              <div className="row" style={{ marginTop: 8 }}>
                <span>Key price <b>{zec(l.keyPrice)}</b></span>
                {phase === "open" && <span>{timeLeft(l.deadline - now)} left</span>}
              </div>
            </a>
          );
        })}
      </div>
    </>
  );
}

function LaunchPage({ mint, wallet }: { mint: string; wallet: Wallet }) {
  const now = useNow();
  const mintKey = useMemo(() => { try { return new PublicKey(mint); } catch { return null; } }, [mint]);
  const me = wallet.address;
  const { data, error, reload } = useChain(async () => {
    if (!mintKey) throw new Error("That is not a valid coin address.");
    const l = await zpad.launch(mintKey);
    if (!l) return null;
    const [key, balance, config] = await Promise.all([
      me ? zpad.key(l.address, me) : null,
      me ? zpad.quoteBalance(me) : 0n,
      zpad.config(),
    ]);
    return { l, key, balance, config };
  }, [mint, me?.toBase58()], 5000);

  if (error) return <div className="note err">{error}</div>;
  if (data === undefined) return <p className="muted">Loading from the chain…</p>;
  if (data === null) return <div className="empty"><p>No ceremony found for this coin.</p><a className="btn" href="#/">See all ceremonies</a></div>;
  const { l, key, balance, config } = data;
  const phase = phaseOf(l, now);
  const share = l.terms.saleSupply / BigInt(l.terms.keys);
  const done = async (p: Promise<unknown>) => { await p; reload(); };
  const needWallet = <button className="btn" onClick={wallet.connect}>Connect wallet</button>;

  let action: ReactNode;
  if (phase === "open") {
    if (key) action = <div className="note ok">You hold key #{key.number}. There is no exit while the ceremony is open. If it does not fill, you are refunded in full.</div>;
    else if (config?.paused) action = <div className="note">New keys are paused right now. Refunds are never paused.</div>;
    else if (!me) action = needWallet;
    else if (balance < l.keyPrice)
      action = (
        <div className="stack">
          <button className="btn" disabled>Take a key for {zec(l.keyPrice)}</button>
          <div className="note">You have {zec(balance)} on Solana. A key costs {zec(l.keyPrice)}.{" "}
            <a href={`https://jup.ag/swap/SOL-${l.quoteMint.toBase58()}`} target="_blank" rel="noreferrer">Get ZEC on Jupiter</a>
          </div>
        </div>
      );
    else action = <Action label={`Take a key for ${zec(l.keyPrice)}`} run={async () => done(wallet.send([await zpad.takeKey(l, me)]))} />;
  } else if (phase === "filled") {
    action = (
      <div className="stack">
        <div className="note ok">Every key is taken. Anyone can launch the coin now.</div>
        {me ? <Action label="Launch the coin" run={async () => done(wallet.send([await zpad.launchCoin(l, me)], [], LAUNCH_COMPUTE_UNITS))} /> : needWallet}
      </div>
    );
  } else if (phase === "launched") {
    action = (
      <div className="stack">
        {key && me && <Action label={`Claim ${amount(share, COIN_DECIMALS)} ${l.symbol}`} run={async () => done(wallet.send([await zpad.claim(l, me, me)]))} />}
        {!key && <div className="note ok">The coin is live. Liquidity is locked for good.</div>}
        <a className="btn ghost" target="_blank" rel="noreferrer"
          href={`https://raydium.io/swap/?inputMint=${l.quoteMint.toBase58()}&outputMint=${l.mint.toBase58()}`}>Trade on Raydium</a>
      </div>
    );
  } else {
    action = (
      <div className="stack">
        <div className="note">{l.status === "open" ? "Time ran out before every key was taken." : "This ceremony filled but was not launched in time."} Every key is refunded in full.</div>
        {key && (me ? <Action label={`Refund ${zec(l.keyPrice)}`} run={async () => done(wallet.send([await zpad.refund(l, me, me)]))} /> : needWallet)}
        {me && l.creator.equals(me) && !l.reserveReturned && (
          <Action ghost label={`Get your ${sol(l.terms.poolReserveLamports)} deposit back`} run={async () => done(wallet.send([await zpad.reclaimReserve(l, me)]))} />
        )}
      </div>
    );
  }

  return (
    <div className="detail">
      <div className="ringbox">
        <Ring total={l.terms.keys} taken={l.keysTaken} mine={key?.number} />
      </div>
      <div className="side">
        <div className="card">
          <Coin l={l} />
          <div style={{ marginTop: 14 }} className="row"><PhaseTag phase={phase} />
            {phase === "open" && <span><b>{timeLeft(l.deadline - now)}</b> left</span>}
            {phase === "filled" && <span>Launch within <b>{timeLeft(l.filledAt + l.terms.graceSecs - now)}</b></span>}
          </div>
        </div>
        <div className="card stack">
          <div><div className="muted">Key price</div><div className="big">{zec(l.keyPrice)}</div></div>
          {action}
        </div>
        <div className="card kv">
          <div className="row"><span>Each key gets</span><b>{amount(share, COIN_DECIMALS)} {l.symbol}</b></div>
          <div className="row"><span>Raised if filled</span><b>{zec(l.keyPrice * BigInt(l.terms.keys))}</b></div>
          <div className="row"><span>Platform fee on a filled raise</span><b>{l.terms.launchFeeBps / 100}%</b></div>
          <div className="row"><span>Refund if not filled</span><b>100%</b></div>
          <div className="row"><span>Opened by</span><b className="mono">{short(l.creator)}</b></div>
          <div className="row"><span>Coin</span>
            <a className="mono" target="_blank" rel="noreferrer" href={`https://solscan.io/token/${l.mint.toBase58()}`}>{short(l.mint)}</a>
          </div>
        </div>
      </div>
    </div>
  );
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Could not read that image."));
    r.readAsDataURL(file);
  });
}

function Create({ wallet }: { wallet: Wallet }) {
  const { data: config, error } = useChain(() => zpad.config(), [], 60_000);
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("");
  const [about, setAbout] = useState("");
  const [price, setPrice] = useState("");
  const [image, setImage] = useState("");
  const [problem, setProblem] = useState("");
  const bytes = (s: string) => new TextEncoder().encode(s).length;

  if (error) return <div className="note err">{error}</div>;
  if (config === undefined) return <p className="muted">Loading from the chain…</p>;
  if (config === null) return <div className="empty"><p>zpad is not open on this network yet.</p></div>;
  const t = config.terms;
  const units = parseUnits(price, ZEC_DECIMALS);
  const priceOk = units !== null && units >= t.minKeyPrice && units <= t.maxKeyPrice;

  const submit = async () => {
    const me = wallet.address;
    if (!me) throw new Error("Connect your wallet first.");
    if (!name.trim() || bytes(name.trim()) > 32) throw new Error("Give the coin a name of up to 32 characters.");
    if (!symbol.trim() || bytes(symbol.trim()) > 10) throw new Error("Give the coin a ticker of up to 10 characters.");
    if (!image) throw new Error("Add an image for the coin.");
    if (!priceOk) throw new Error(`Set a key price between ${zec(t.minKeyPrice)} and ${zec(t.maxKeyPrice)}.`);
    let uri = "https://example.com/local.json";
    if (!LOCAL) {
      const res = await fetch("/api/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), symbol: symbol.trim(), description: about.trim(), image }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.uri) throw new Error(body.error ?? "Could not save the coin's image. Try again.");
      uri = body.uri;
    }
    const { ix, mint } = await zpad.createLaunch({ creator: me, name: name.trim(), symbol: symbol.trim(), uri, keyPrice: units! });
    await wallet.send([ix], [mint]);
    location.hash = `#/c/${mint.publicKey.toBase58()}`;
  };

  return (
    <>
      <div className="head"><div><h1>Open a ceremony</h1><p>{t.keys} keys, one price, {span(t.durationSecs)} to fill.</p></div></div>
      {config.paused && <div className="note" style={{ marginBottom: 16 }}>New ceremonies are paused right now.</div>}
      <form className="new" onSubmit={(e) => e.preventDefault()}>
        <label>Coin name<input type="text" name="name" value={name} maxLength={32} onChange={(e) => setName(e.target.value)} /></label>
        <label>Ticker<input type="text" name="symbol" value={symbol} maxLength={10} onChange={(e) => setSymbol(e.target.value.toUpperCase())} /></label>
        <label>Image <small>PNG, JPG, WebP or GIF, up to 1 MB</small>
          <div className="pick">
            {image && <img src={image} alt="" />}
            <input type="file" name="image" accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                setProblem("");
                if (!f) return;
                if (f.size > 1_000_000) { setImage(""); setProblem("That image is over 1 MB. Pick a smaller one."); return; }
                setImage(await fileToDataUrl(f));
              }} />
          </div>
          {problem && <div className="note err">{problem}</div>}
        </label>
        <label>About <small>optional</small><textarea name="about" value={about} maxLength={500} onChange={(e) => setAbout(e.target.value)} /></label>
        <label>Key price in ZEC <small>between {amount(t.minKeyPrice, ZEC_DECIMALS)} and {amount(t.maxKeyPrice, ZEC_DECIMALS)}</small>
          <input type="text" name="price" inputMode="decimal" placeholder="0.01" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <div className="card kv">
          <div className="row"><span>Raised if all {t.keys} keys are taken</span><b>{priceOk ? zec(units! * BigInt(t.keys)) : "—"}</b></div>
          <div className="row"><span>Each key gets</span><b>{amount(t.saleSupply / BigInt(t.keys), COIN_DECIMALS)} coins</b></div>
          <div className="row"><span>Fee to open</span><b>{sol(t.creationFeeLamports)}</b></div>
          <div className="row"><span>Pool deposit</span><b>{sol(t.poolReserveLamports)}</b></div>
          <p className="muted">The deposit pays for the liquidity pool. If the ceremony does not fill you get all of it back; if it fills you get back what the pool did not use.</p>
        </div>
        {wallet.address
          ? <Action label="Open the ceremony" disabled={config.paused} run={submit} />
          : <button className="btn" type="button" onClick={wallet.connect}>Connect wallet</button>}
      </form>
    </>
  );
}

function MyKeys({ wallet }: { wallet: Wallet }) {
  const now = useNow();
  const me = wallet.address;
  const { data, error } = useChain(async () => {
    if (!me) return [];
    const [keys, all] = await Promise.all([zpad.keysOf(me), zpad.launches()]);
    return keys.map((k: Key) => ({ k, l: all.find((l) => l.address.equals(k.launch)) })).filter((x) => x.l) as { k: Key; l: Launch }[];
  }, [me?.toBase58()]);
  return (
    <>
      <div className="head"><div><h1>My keys</h1><p>Keys you hold that are not yet claimed or refunded.</p></div></div>
      {!me && <div className="empty"><p>Connect your wallet to see your keys.</p><button className="btn" onClick={wallet.connect}>Connect wallet</button></div>}
      {error && <div className="note err">{error}</div>}
      {me && data && data.length === 0 && <div className="empty"><p>You hold no keys right now.</p><a className="btn" href="#/">See ceremonies</a></div>}
      <div className="grid">
        {data?.map(({ k, l }) => {
          const phase = phaseOf(l, now);
          return (
            <a className="card" key={k.address.toBase58()} href={`#/c/${l.mint.toBase58()}`}>
              <Coin l={l} />
              <div className="row" style={{ marginTop: 14 }}><span>Key <b>#{k.number}</b></span><PhaseTag phase={phase} /></div>
              <div className="row" style={{ marginTop: 8 }}>
                <span>{phase === "launched" ? "Coins ready to claim" : phase === "failed" ? "Refund ready" : `${l.keysTaken} of ${l.terms.keys} keys taken`}</span>
              </div>
            </a>
          );
        })}
      </div>
    </>
  );
}

function App() {
  const route = useRoute();
  const wallet = useWallet();
  const page = route[0] ?? "";
  return (
    <>
      <header className="top"><div className="wrap">
        <a className="brand" href="/"><img src="/logo.png" alt="" />zpad</a>
        <nav>
          <a className={page === "" || page === "c" ? "on" : ""} href="#/">Ceremonies</a>
          <a className={page === "new" ? "on" : ""} href="#/new">Open one</a>
          <a className={page === "keys" ? "on" : ""} href="#/keys">My keys</a>
        </nav>
        <div className="right">
          {wallet.address
            ? <button className="btn ghost small" onClick={wallet.disconnect} title="Disconnect">{short(wallet.address)}</button>
            : <button className="btn small" onClick={wallet.connect}>Connect wallet</button>}
        </div>
      </div></header>
      <main><div className="wrap">
        {page === "c" && route[1] ? <LaunchPage mint={route[1]} wallet={wallet} />
          : page === "new" ? <Create wallet={wallet} />
          : page === "keys" ? <MyKeys wallet={wallet} />
          : <Home />}
      </div></main>
      <footer><div className="wrap">
        zpad is experimental and unaudited. Coins launched here can go to zero. One key per wallet is not one key per person.
        ZEC on Solana is a bridged token. zpad is not affiliated with Electric Coin Co. or the Zcash Foundation.
      </div></footer>
    </>
  );
}

export function start() {
  createRoot(document.getElementById("root")!).render(<App />);
}
