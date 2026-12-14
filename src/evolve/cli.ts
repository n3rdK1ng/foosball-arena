// Usage: pnpm league <name> [--rounds 5] [--players deepseek,glm] [--free]
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { MatchPool } from "../arena/pool.ts";
import { Langfuse } from "./langfuse.ts";
import { League, type Player } from "./league.ts";

const root = resolve(import.meta.dirname, "../..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    rounds: { type: "string", default: "5" },
    players: { type: "string", default: "deepseek,glm" },
    free: { type: "boolean", default: false },
  },
});
const name = positionals[0];
if (!name || !/^[\w-]+$/.test(name)) {
  console.error("Usage: pnpm league <name> [--rounds 5] [--players deepseek,glm] [--free]");
  process.exit(1);
}
type Entry = Omit<Player, "id"> & { freeModel?: string };
const known = JSON.parse(await readFile(join(root, "players.json"), "utf8")) as Record<string, Entry>;
const players = values.players.split(",").map((id): Player => {
  const entry = known[id];
  if (!entry) throw new Error(`Unknown player "${id}". Known: ${Object.keys(known).join(", ")}`);
  const { freeModel, ...player } = entry;
  return { id, ...player, ...(values.free && freeModel && { model: freeModel }) };
});
if (players.length !== 2 || players[0]!.id === players[1]!.id) throw new Error("A league needs two different players");
if (players.some(({ model }) => model.startsWith("opencode-go/")) && !process.env["OPENCODE_API_KEY"]) {
  throw new Error("Set OPENCODE_API_KEY in .env, or use --free to play with free models");
}

const langfuse = Langfuse.fromEnv();
console.log(`Langfuse tracing is ${langfuse ? "on" : "off"}`);
const pool = new MatchPool();
const league = await League.open(join(root, "runs", name), players as [Player, Player], pool, langfuse);
for (let i = 0; i < Number(values.rounds); i++) await league.playRound();
await pool.close();
