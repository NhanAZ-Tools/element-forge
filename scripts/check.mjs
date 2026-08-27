import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const projectRoot = resolve(import.meta.dirname, "..");
const manifestPath = join(projectRoot, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

function collectFiles(directory, extension, output = []) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      collectFiles(path, extension, output);
    } else if (extname(path) === extension) {
      output.push(path);
    }
  }
  return output;
}

function assertFile(relativePath) {
  const absolutePath = join(projectRoot, relativePath);
  if (!existsSync(absolutePath)) {
    throw new Error(`Manifest references a missing file: ${relativePath}`);
  }
}

if (manifest.manifest_version !== 3) {
  throw new Error("manifest.json must use Manifest V3.");
}

for (const permission of ["activeTab", "scripting", "storage"]) {
  if (!manifest.permissions?.includes(permission)) {
    throw new Error(`manifest.json is missing the required ${permission} permission.`);
  }
}

assertFile(manifest.action.default_popup);
const actionIcons = manifest.action.default_icon || {};
for (const icon of typeof actionIcons === "string" ? [actionIcons] : Object.values(actionIcons)) {
  assertFile(icon);
}
for (const icon of Object.values(manifest.icons || {})) {
  assertFile(icon);
}
for (const contentScript of manifest.content_scripts || []) {
  for (const script of contentScript.js || []) {
    assertFile(script);
  }
}

const javascriptFiles = collectFiles(join(projectRoot, "src"), ".js");
for (const file of javascriptFiles) {
  const check = spawnSync(process.execPath, ["--check", file], {
    cwd: projectRoot,
    encoding: "utf8",
  });
  if (check.status !== 0) {
    process.stderr.write(check.stderr);
    process.exit(check.status || 1);
  }
}

console.log(
  `Validated Manifest V${manifest.manifest_version}, ${javascriptFiles.length} JavaScript files, and all manifest file references.`,
);
