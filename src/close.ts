// Owner-only page: closes an upgradeable program and returns its SOL
// deposit to the owner's wallet. The wallet must be the upgrade authority.
import { Buffer } from "buffer";
(globalThis as any).Buffer ??= Buffer;
import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const PROGRAMS = [
  { name: "Step Pad", id: new PublicKey("9Luz8bdRhSFbzc2e7uA74FEzM5PXVTKVJb36ovQTUNKE") },
  { name: "zpad", id: new PublicKey("Dw4qKHmKvChfDSCKkK47JuKvL5NuSMoGsJrBzLRAdDRk") },
];
const connection = new Connection(import.meta.env.VITE_RPC_URL ?? "https://api.mainnet-beta.solana.com", "confirmed");
const $ = (id: string) => document.getElementById(id)!;
const provider = () => (window as any).phantom?.solana ?? (window as any).solana ?? null;
let wallet: PublicKey | null = null;

async function state(id: PublicKey) {
  const [programData] = PublicKey.findProgramAddressSync([id.toBuffer()], LOADER);
  const info = await connection.getAccountInfo(programData);
  if (!info) return { programData, closed: true as const };
  // ProgramData layout: u32 tag (3), u64 slot, Option<Pubkey> authority.
  const authority = info.data[12] === 1 ? new PublicKey(info.data.subarray(13, 45)) : null;
  return { programData, closed: false as const, authority, sol: info.lamports / 1e9 };
}

async function render() {
  const list = $("list");
  list.innerHTML = "";
  for (const p of PROGRAMS) {
    const s = await state(p.id);
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `<h2>${p.name}</h2><div class="mono">${p.id.toBase58()}</div>`;
    const note = document.createElement("p");
    note.className = "note";
    card.append(note);
    if (s.closed) {
      note.textContent = "Closed. Nothing left to do.";
      note.classList.add("ok");
    } else {
      note.textContent = `Deposit: ${s.sol.toFixed(4)} SOL. Owner: ${s.authority?.toBase58() ?? "none"}`;
      const b = document.createElement("button");
      const mine = !!wallet && !!s.authority && s.authority.equals(wallet);
      b.textContent = `Close ${p.name} and get ${s.sol.toFixed(4)} SOL`;
      b.disabled = !mine;
      const msg = document.createElement("p");
      msg.className = "note";
      if (wallet && !mine) msg.textContent = "The connected wallet is not this program's owner.";
      b.onclick = async () => {
        b.disabled = true;
        msg.className = "note";
        msg.textContent = "Waiting for your wallet…";
        try {
          const tx = new Transaction().add(
            new TransactionInstruction({
              programId: LOADER,
              keys: [
                { pubkey: s.programData, isSigner: false, isWritable: true },
                { pubkey: wallet!, isSigner: false, isWritable: true },
                { pubkey: wallet!, isSigner: true, isWritable: false },
                { pubkey: p.id, isSigner: false, isWritable: true },
              ],
              data: Buffer.from([5, 0, 0, 0]),
            }),
          );
          tx.feePayer = wallet!;
          const latest = await connection.getLatestBlockhash("confirmed");
          tx.recentBlockhash = latest.blockhash;
          const signed = await provider().signTransaction(tx);
          const signature = await connection.sendRawTransaction(signed.serialize());
          const res = await connection.confirmTransaction({ signature, ...latest }, "confirmed");
          if (res.value.err) throw new Error(JSON.stringify(res.value.err));
          await render();
        } catch (e: any) {
          msg.className = "note err";
          msg.textContent = /reject/i.test(String(e?.message)) ? "You cancelled it in your wallet." : `Failed: ${String(e?.message ?? e).slice(0, 160)}`;
          b.disabled = false;
        }
      };
      card.append(b, msg);
    }
    list.append(card);
  }
}

$("connect").onclick = async () => {
  const p = provider();
  if (!p) {
    location.href = `https://phantom.app/ul/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`;
    return;
  }
  const r = await p.connect();
  wallet = new PublicKey(r.publicKey.toBase58());
  $("who").textContent = `Connected: ${wallet.toBase58()}`;
  ($("connect") as HTMLButtonElement).style.display = "none";
  render();
};
render();
