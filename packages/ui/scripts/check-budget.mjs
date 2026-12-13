import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

const manifest = JSON.parse(await readFile("dist/.vite/manifest.json", "utf8"));
function staticJavaScript(roots) {
  const visited = new Set();
  const files = new Set();
  function visit(key) {
    if (visited.has(key)) return;
    visited.add(key);
    const chunk = manifest[key];
    if (!chunk) throw new Error(`Missing JavaScript chunk: ${key}`);
    if (chunk.file.endsWith(".js")) files.add(join("dist", `${chunk.file}.gz`));
    for (const dependency of chunk.imports ?? []) visit(dependency);
  }
  for (const key of roots) visit(key);
  if (!files.size) throw new Error("No JavaScript found in the build manifest.");
  return size(files);
}

async function size(files) {
  const entries = await Promise.all(Array.from(files, (file) => stat(file)));
  return entries.reduce((total, file) => total + file.size, 0);
}

const files = await readdir("dist", { recursive: true });
const entries = Object.keys(manifest).filter((key) => manifest[key].isEntry);
const entry = await staticJavaScript(entries);
const approval = await staticJavaScript([...entries, "src/workspaces/approvals/Approvals.tsx"]);
const activity = await staticJavaScript([...entries, "src/workspaces/runs/Runs.tsx"]);
// Already-compressed images ship as-is if Vite emits no Brotli sidecar.
const total = await size(files.filter((file) =>
  file.endsWith(".br") || (file.endsWith(".webp") && !files.includes(`${file}.br`))
).map((file) => join("dist", file)));
const budgets = [
  ["Initial JavaScript (gzip)", entry, 140_000],
  ["Shell and approval inbox (gzip)", approval, 140_000],
  ["Shell and activity feed (gzip)", activity, 140_000],
  ["Total compressed assets (Brotli)", total, 550_000],
];
for (const [label, bytes, limit] of budgets) {
  console.log(`${label}: ${bytes.toLocaleString()} B / ${limit.toLocaleString()} B`);
  if (bytes >= limit) process.exitCode = 1;
}

const sourceFiles = (await readdir("src", { recursive: true })).filter((file) => /\.[jt]sx?$/.test(file));
const banned = /["'](?:react-diff-viewer|monaco-editor)(?:\/[^"']*)?["']/;
const packageJson = await readFile("package.json", "utf8");
for (const file of sourceFiles) {
  if (banned.test(await readFile(join("src", file), "utf8"))) {
    throw new Error(`Banned editor or diff dependency in src/${file}`);
  }
}
if (banned.test(packageJson)) throw new Error("Banned editor or diff dependency in package.json");
