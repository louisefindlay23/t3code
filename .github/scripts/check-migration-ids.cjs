// Run on a merged tree by upstream-sync: git merges a fork and an upstream migration with the same id cleanly.
const fs = require("node:fs");

const source = fs.readFileSync("apps/server/src/persistence/Migrations.ts", "utf8");
const entries = [...source.matchAll(/\[\s*(\d+),\s*"(\w+)",\s*\(\) => import\(/g)].map((match) => [
  Number(match[1]),
  match[2],
]);
const forkNames = new Set(
  /FORK_MIGRATION_NAMES[^=]*=\s*new Set\(\[([^\]]*)\]/
    .exec(source)[1]
    .match(/"(\w+)"/g)
    .map((name) => name.slice(1, -1)),
);
const problems = entries.flatMap(([id, name], index) => {
  const previous = entries[index - 1];
  if (previous && id !== previous[0] + 1) {
    return [`${id}_${name} follows ${previous[0]}_${previous[1]}`];
  }
  return forkNames.has(name) || !entries.slice(0, index).some(([, other]) => forkNames.has(other))
    ? []
    : [`upstream ${id}_${name} comes after a fork migration`];
});
if (problems.length > 0) {
  const next = Math.max(...entries.map(([id]) => id)) + 1;
  console.error(
    `Migration ids collide or are out of order: ${problems.join("; ")}. Move the fork migration to id ${next} (see AGENTS.md).`,
  );
  process.exit(1);
}
