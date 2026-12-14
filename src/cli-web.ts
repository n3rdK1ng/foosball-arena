// Usage: pnpm web <league>          open the viewer with live reload
//        pnpm web <league> --build  build the static site into dist/
//        pnpm web <league> --deploy build it and put it on Cloudflare
import { spawnSync } from "node:child_process";
import { access } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build, createServer } from "vite";
import { exportLeague } from "./evolve/publish.ts";

const root = resolve(import.meta.dirname, "..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    build: { type: "boolean", default: false },
    deploy: { type: "boolean", default: false },
  },
});
const name = positionals[0];
if (!name || !/^[\w-]+$/.test(name)) {
  console.error("Usage: pnpm web <league> [--build | --deploy]");
  process.exit(1);
}
const run = join(root, "runs", name);
await access(join(run, "league.json")).catch(() => {
  console.error(`There is no league called "${name}" yet`);
  process.exit(1);
});
await exportLeague(run, join(root, "web/public/data"));

if (values.build || values.deploy) {
  await build({ configFile: join(root, "vite.config.ts") });
  if (values.deploy) {
    const { status } = spawnSync("pnpm", ["exec", "wrangler", "deploy"], { cwd: root, stdio: "inherit" });
    process.exit(status ?? 1);
  }
} else {
  const server = await createServer({ configFile: join(root, "vite.config.ts") });
  await server.listen();
  server.printUrls();
}
