// @solana/web3.js expects Node's Buffer as a global; set it before anything else loads.
import { Buffer } from "buffer";
(globalThis as any).Buffer ??= Buffer;

const { start } = await import("./App");
start();
