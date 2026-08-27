import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const projectRoot = resolve(import.meta.dirname, "..");
const sourcePath = join(projectRoot, "src", "assets", "pen-square.svg");
const outputDirectory = join(projectRoot, "src", "assets", "icons");
const sizes = [16, 32, 48, 128];

function findBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    process.platform === "win32" && join(process.env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    process.platform === "win32" && join(process.env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    process.platform === "win32" && join(process.env.ProgramFiles || "", "Google", "Chrome", "Application", "chrome.exe"),
    process.platform === "win32" && join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
    process.platform === "darwin" && "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    process.platform === "linux" && "/usr/bin/google-chrome",
    process.platform === "linux" && "/usr/bin/chromium",
  ].filter(Boolean);

  return candidates.find((candidate) => existsSync(candidate)) || null;
}

function verifyPng(buffer, expectedSize, path) {
  const signature = buffer.subarray(0, 8).toString("hex");
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const hasRenderedContent = buffer.length > expectedSize * 8;
  if (
    signature !== "89504e470d0a1a0a" ||
    width !== expectedSize ||
    height !== expectedSize ||
    !hasRenderedContent
  ) {
    throw new Error(`Unexpected PNG output for ${path}: ${width}x${height}`);
  }
}

async function waitForPng(path, expectedSize) {
  const deadline = Date.now() + 10_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const buffer = await readFile(path);
      verifyPng(buffer, expectedSize, path);
      return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw lastError || new Error(`Timed out waiting for ${path}.`);
}

const browserPath = findBrowser();
if (!browserPath) {
  throw new Error("Chrome or Edge is required to render extension icons from the SVG source.");
}

const svg = await readFile(sourcePath, "utf8");
const html = `<!doctype html><style>
  html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; background: transparent; }
  svg { display: block; width: 100vw; height: 100vh; }
</style>${svg}`;
const pageUrl = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
await mkdir(outputDirectory, { recursive: true });
for (const size of sizes) {
  const outputPath = join(outputDirectory, `icon-${size}.png`);
  const profileDirectory = await mkdtemp(join(tmpdir(), "element-forge-icon-render-"));
  const viewportSize = size === 128 ? 64 : size;
  const deviceScaleFactor = size === 128 ? 2 : 1;

  if (!basename(profileDirectory).startsWith("element-forge-icon-render-")) {
    throw new Error("Refusing to use an unexpected temporary browser profile path.");
  }

  try {
    await rm(outputPath, { force: true });
    const result = spawnSync(
      browserPath,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--run-all-compositor-stages-before-draw",
        "--virtual-time-budget=500",
        "--default-background-color=00000000",
        `--force-device-scale-factor=${deviceScaleFactor}`,
        `--user-data-dir=${profileDirectory}`,
        `--window-size=${viewportSize},${viewportSize}`,
        `--screenshot=${outputPath}`,
        pageUrl,
      ],
      { encoding: "utf8", windowsHide: true },
    );

    if (result.status !== 0) {
      throw new Error(result.stderr || `Browser icon rendering failed for ${size}px.`);
    }
    await waitForPng(outputPath, size);
  } finally {
    await rm(profileDirectory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  }
}

console.log(`Rendered ${sizes.length} PNG icons from src/assets/pen-square.svg.`);
