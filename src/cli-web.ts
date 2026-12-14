// Usage: pnpm web <league>          open the viewer with live reload
//        pnpm web <league> --build  build the static site into dist/
//        pnpm web <league> --deploy build it and put it on Cloudflare
import { spawnSync } from "node:child_process";
import { access, cp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build, createServer } from "vite";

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
// Only the site folder is public. The rest of a run holds OpenCode's own state.
const site = join(root, "runs", name, "site");
await access(join(site, "league.json")).catch(() => {
  console.error(`There is no league called "${name}" yet`);
  process.exit(1);
});
const data = join(root, "web/public/data");
await rm(data, { recursive: true, force: true });
await cp(site, data, { recursive: true });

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
