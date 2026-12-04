// Fails when a migration file that upstream's pinned base lacks is not in FORK_MIGRATION_NAMES.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

const dir = "apps/server/src/persistence/Migrations";
const base = /PATCH_BASE_SHA: (\w+)/.exec(
  fs.readFileSync(".github/workflows/patched-nightly.yml", "utf8"),
)[1];
const upstream = new Set(
  execFileSync("git", ["ls-tree", "--name-only", base, `${dir}/`], { encoding: "utf8" })
    .split("\n")
    .map((path) => path.split("/").pop()),
);
const listed = new Set(
  /FORK_MIGRATION_NAMES[^=]*=\s*new Set\(\[([^\]]*)\]/
    .exec(fs.readFileSync(`${dir}.ts`, "utf8"))?.[1]
    .match(/"(\w+)"/g)
    ?.map((name) => name.slice(1, -1)),
);
const missing = fs
  .readdirSync(dir)
  .filter((file) => /^\d+_\w+\.ts$/.test(file) && !upstream.has(file))
  .filter((file) => !listed.has(file.replace(/^\d+_|\.ts$/g, "")));
if (missing.length > 0) {
  console.error(`Add to FORK_MIGRATION_NAMES in ${dir}.ts (see AGENTS.md): ${missing.join(", ")}`);
  process.exit(1);
}
