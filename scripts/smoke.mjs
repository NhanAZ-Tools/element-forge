import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, normalize, resolve } from "node:path";
import { execFile, spawn } from "node:child_process";

const projectRoot = resolve(import.meta.dirname, "..");
const fixture = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <style>
      #link { color: rgb(0, 0, 0); }
      .catalog-card { color: rgb(51, 68, 85); font-size: 18px; font-weight: 600; border-radius: 12px; }
    </style>
  </head>
  <body>
    <aside class="promo">Promotion</aside>
    <p id="message"><strong>Old message</strong></p>
    <a id="link" href="#test">Link</a>
    <section id="remove">Remove me</section>
    <main id="catalog">
      <article class="catalog-card" data-label="First card"><strong>Card one</strong></article>
      <article class="catalog-card">Card two</article>
      <article class="catalog-card">Card three</article>
    </main>
  </body>
</html>`;

function findCompatibleBrowser() {
  const candidates = [
    process.env.CHROME_PATH,
    process.platform === "win32" && join(process.env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    process.platform === "win32" && join(process.env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    process.platform === "win32" && join(process.env.LOCALAPPDATA || "", "Chromium", "Application", "chrome.exe"),
    process.platform === "win32" && join(process.env.ProgramFiles || "", "Chromium", "Application", "chrome.exe"),
    process.platform === "darwin" && "/Applications/Chromium.app/Contents/MacOS/Chromium",
    process.platform === "linux" && "/usr/bin/chromium",
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (normalize(candidate) && basename(candidate) && existsSync(candidate)) {
        return candidate;
      }
    } catch (_error) {
      // Try the next platform-specific path.
    }
  }
  return null;
}

async function waitFor(operation, { timeout = 10_000, interval = 100 } = {}) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await operation();
      if (value) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, interval));
  }
  throw lastError || new Error("Timed out waiting for the browser.");
}

async function reservePort() {
  const server = createServer();
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const { port } = server.address();
  await new Promise((resolveClose) => server.close(resolveClose));
  return port;
}

function listen(server) {
  return new Promise((resolveListen) => {
    server.listen(0, "127.0.0.1", () => resolveListen(server.address().port));
  });
}

function waitForExit(child, timeout = 5_000) {
  if (child.exitCode !== null) {
    return Promise.resolve();
  }

  return Promise.race([
    new Promise((resolveExit) => child.once("exit", resolveExit)),
    new Promise((resolveTimeout) => setTimeout(resolveTimeout, timeout)),
  ]);
}

async function terminateProcessTree(child, browserProcessId) {
  if (process.platform === "win32") {
    const processId = browserProcessId || child.pid;
    if (!processId) {
      return;
    }
    const taskkillPath = join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
    await new Promise((resolveTaskkill) => {
      execFile(
        taskkillPath,
        ["/PID", String(processId), "/T", "/F"],
        { windowsHide: true },
        () => resolveTaskkill(),
      );
    });
  } else if (child.exitCode === null) {
    child.kill("SIGTERM");
  }

  await waitForExit(child);
}

class CdpSession {
  static async connect(webSocketUrl) {
    const session = new CdpSession(webSocketUrl);
    await session.ready;
    return session;
  }

  constructor(webSocketUrl) {
    this.nextId = 1;
    this.pending = new Map();
    this.socket = new WebSocket(webSocketUrl);
    this.ready = new Promise((resolveReady, rejectReady) => {
      this.socket.addEventListener("open", resolveReady, { once: true });
      this.socket.addEventListener("error", rejectReady, { once: true });
    });
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (!message.id || !this.pending.has(message.id)) {
        return;
      }
      const { resolveRequest, rejectRequest } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        rejectRequest(new Error(message.error.message));
      } else {
        resolveRequest(message.result);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolveRequest, rejectRequest) => {
      this.pending.set(id, { resolveRequest, rejectRequest });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  }

  close() {
    this.socket.close();
  }
}

async function createTarget(debugPort, url) {
  const response = await fetch(
    `http://127.0.0.1:${debugPort}/json/new?${encodeURIComponent(url)}`,
    { method: "PUT" },
  );
  if (!response.ok) {
    throw new Error(`Could not create Chrome target: ${response.status}`);
  }
  return response.json();
}

async function getExtensionId() {
  const manifest = JSON.parse(await readFile(join(projectRoot, "manifest.json"), "utf8"));
  if (!manifest.key) {
    throw new Error("The smoke test needs manifest.key to determine the unpacked extension ID.");
  }
  const digest = createHash("sha256")
    .update(Buffer.from(manifest.key, "base64"))
    .digest()
    .subarray(0, 16);
  return Array.from(digest)
    .flatMap((byte) => [byte >> 4, byte & 15])
    .map((nibble) => String.fromCharCode(97 + nibble))
    .join("");
}

async function waitForPageCondition(session, expression) {
  return waitFor(async () => session.evaluate(expression), { timeout: 8_000 });
}

const browserPath = findCompatibleBrowser();
if (!browserPath) {
  console.log("A compatible Edge/Chromium browser was not found. Set CHROME_PATH to Edge, Chromium, or Chrome for Testing.");
  process.exit(0);
}

const profileDirectory = await mkdtemp(join(tmpdir(), "element-forge-smoke-"));
const expectedPrefix = "element-forge-smoke-";
if (!basename(profileDirectory).startsWith(expectedPrefix)) {
  throw new Error("Refusing to use an unexpected temporary profile path.");
}

const fixtureServer = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(fixture);
});
const fixturePort = await listen(fixtureServer);
const debugPort = await reservePort();
const chrome = spawn(
  browserPath,
  [
    "--disable-gpu",
    "--disable-breakpad",
    "--disable-crash-reporter",
    "--window-position=-10000,-10000",
    "--window-size=800,600",
    "--no-first-run",
    "--no-default-browser-check",
    `--user-data-dir=${profileDirectory}`,
    `--disable-extensions-except=${projectRoot}`,
    `--load-extension=${projectRoot}`,
    `--remote-debugging-port=${debugPort}`,
    "about:blank",
  ],
  { stdio: "ignore", windowsHide: true },
);

let extensionSession;
let pageSession;
let browserProcessId = chrome.pid;
try {
  await waitFor(async () => {
    const response = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
    return response.ok;
  });
  const versionInfo = await (
    await fetch(`http://127.0.0.1:${debugPort}/json/version`)
  ).json();
  const browserSession = await CdpSession.connect(versionInfo.webSocketDebuggerUrl);
  const processInfo = await browserSession.send("SystemInfo.getProcessInfo");
  browserProcessId = processInfo.processInfo.find((process) => process.type === "browser")?.id || browserProcessId;
  browserSession.close();

  const extensionId = await getExtensionId();
  const popupTarget = await createTarget(
    debugPort,
    `chrome-extension://${extensionId}/src/popup/popup.html`,
  );
  extensionSession = await CdpSession.connect(popupTarget.webSocketDebuggerUrl);
  const inspectExtensionContext = () => extensionSession.evaluate(`({
      href: location.href,
      runtimeId: chrome.runtime?.id || null,
      hasStorage: Boolean(chrome.storage?.local),
      pageText: document.body?.innerText?.slice(0, 200) || ""
    })`);
  try {
    await waitFor(async () => {
      const context = await inspectExtensionContext();
      return context.hasStorage ? context : null;
    });
  } catch (_error) {
    throw new Error(`Extension page did not load: ${JSON.stringify(await inspectExtensionContext())}`);
  }
  const popupTheme = await extensionSession.evaluate(`(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images).map((image) => {
      if (image.complete) return Promise.resolve();
      return new Promise((resolveImage) => {
        image.addEventListener("load", resolveImage, { once: true });
        image.addEventListener("error", resolveImage, { once: true });
      });
    }));
    const logo = document.querySelector(".logo");
    return {
      fontFamily: getComputedStyle(document.documentElement).fontFamily,
      visibleFonts: [...new Set(Array.from(document.querySelectorAll("body *"))
        .filter((element) => getComputedStyle(element).display !== "none")
        .map((element) => getComputedStyle(element).fontFamily))],
      primaryColor: getComputedStyle(document.querySelector("#pick-element")).backgroundColor,
      logoLoaded: Boolean(logo?.complete && logo.naturalWidth > 0),
      staticIconsLoaded: Array.from(document.images).every((image) => image.complete && image.naturalWidth > 0),
      customSelectReady: document.querySelector("#rule-action").hidden &&
        Boolean(document.querySelector("#rule-action-trigger"))
    };
  })()`);
  assert.match(popupTheme.fontFamily, /Space Grotesk/);
  assert.equal(
    popupTheme.visibleFonts.every((font) => font.includes("Space Grotesk")),
    true,
    `Unexpected popup font stack: ${JSON.stringify(popupTheme.visibleFonts)}`,
  );
  assert.equal(popupTheme.primaryColor, "rgb(232, 93, 106)");
  assert.equal(popupTheme.logoLoaded, true);
  assert.equal(popupTheme.staticIconsLoaded, true);
  assert.equal(popupTheme.customSelectReady, true);

  const modalTheme = await extensionSession.evaluate(`(async () => {
    const decision = ElementForgeModal.confirm({
      title: "Delete this rule?",
      message: "The hide rule for this site will be permanently removed.",
      confirmLabel: "Delete rule"
    });
    await new Promise(requestAnimationFrame);
    const layer = document.querySelector(".modal-layer");
    const card = layer.querySelector(".modal-card");
    const cancel = layer.querySelector(".modal-cancel");
    const rectangle = card.getBoundingClientRect();
    const audit = {
      visible: !layer.hidden && getComputedStyle(layer).display !== "none",
      title: layer.querySelector("#modal-title").textContent,
      fontFamily: getComputedStyle(card).fontFamily,
      backgroundColor: getComputedStyle(card).backgroundColor,
      borderRadius: getComputedStyle(card).borderRadius,
      fitsPopup: rectangle.left >= 0 && rectangle.right <= innerWidth &&
        rectangle.top >= 0 && rectangle.bottom <= innerHeight,
      cancelFocused: document.activeElement === cancel
    };
    cancel.click();
    audit.cancelResult = await decision;
    audit.closed = layer.hidden;
    return audit;
  })()`);
  assert.equal(modalTheme.visible, true);
  assert.equal(modalTheme.title, "Delete this rule?");
  assert.match(modalTheme.fontFamily, /Space Grotesk/);
  assert.equal(modalTheme.backgroundColor, "rgb(255, 250, 250)");
  assert.equal(modalTheme.borderRadius, "16px");
  assert.equal(modalTheme.fitsPopup, true);
  assert.equal(modalTheme.cancelFocused, true);
  assert.equal(modalTheme.cancelResult, false);
  assert.equal(modalTheme.closed, true);

  const domain = "127.0.0.1";
  const now = new Date().toISOString();
  const rules = [
    { id: "hide", domain, selector: ".promo", action: "hide", payload: {}, enabled: true, createdAt: now, updatedAt: now },
    { id: "remove", domain, selector: "#remove", action: "remove", payload: {}, enabled: true, createdAt: now, updatedAt: now },
    { id: "style", domain, selector: "#link", action: "restyle", payload: { css: "color: rgb(232, 93, 106) !important;" }, enabled: true, createdAt: now, updatedAt: now },
    { id: "modify", domain, selector: "#message", action: "modify", payload: { mode: "text", value: "Forged", attributeName: "" }, enabled: true, createdAt: now, updatedAt: now },
  ];
  await extensionSession.evaluate(`new Promise((resolve, reject) => {
    chrome.storage.local.set({ "elementForge.rules.v1": ${JSON.stringify(rules)} }, () => {
      chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(true);
    });
  })`);

  const pageTarget = await createTarget(debugPort, `http://127.0.0.1:${fixturePort}/`);
  pageSession = await CdpSession.connect(pageTarget.webSocketDebuggerUrl);
  await waitForPageCondition(
    pageSession,
    `document.readyState === "complete" &&
      getComputedStyle(document.querySelector(".promo")).display === "none" &&
      document.querySelector("#remove") === null &&
      document.querySelector("#message").textContent === "Forged" &&
      getComputedStyle(document.querySelector("#link")).color === "rgb(232, 93, 106)"`,
  );

  await fetch(`http://127.0.0.1:${debugPort}/json/activate/${pageTarget.id}`);
  const previewResponse = await extensionSession.evaluate(`new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
      chrome.tabs.sendMessage(tab.id, {
        type: "element-forge:preview-rule",
        ruleId: "remove"
      }, (response) => {
        chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(response);
      });
    });
  })`);
  assert.equal(previewResponse.ok, true);
  assert.equal(previewResponse.matchCount, 1);
  assert.equal(previewResponse.duration, 4200);
  const originalPreview = await waitFor(async () => pageSession.evaluate(`(() => {
    const root = document.querySelector('[data-element-forge-root="rule-preview"]');
    const shadow = root?.shadowRoot;
    const outline = shadow?.querySelector(".preview-outline");
    return document.querySelector("#remove")?.textContent === "Remove me" && root
      ? {
          banner: shadow.querySelector(".preview-banner").textContent,
          outlineCount: shadow.querySelectorAll(".preview-outline").length,
          outlineVisible: getComputedStyle(outline).display === "block"
        }
      : null;
  })()`), { timeout: 4_000 });
  assert.match(originalPreview.banner, /Showing original Remove rule · 1 match/);
  assert.equal(originalPreview.outlineCount, 1);
  assert.equal(originalPreview.outlineVisible, true);
  await waitForPageCondition(
    pageSession,
    `document.querySelector('[data-element-forge-root="rule-preview"]') === null &&
      document.querySelector("#remove") === null`,
  );

  await extensionSession.evaluate(`new Promise((resolve, reject) => {
    chrome.storage.local.get("elementForge.rules.v1", (result) => {
      const disabled = result["elementForge.rules.v1"].map((rule) => ({ ...rule, enabled: false }));
      chrome.storage.local.set({ "elementForge.rules.v1": disabled }, () => {
        chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(true);
      });
    });
  })`);

  await waitForPageCondition(
    pageSession,
    `getComputedStyle(document.querySelector(".promo")).display !== "none" &&
      document.querySelector("#remove") !== null &&
      document.querySelector("#message > strong")?.textContent === "Old message" &&
      getComputedStyle(document.querySelector("#link")).color === "rgb(0, 0, 0)"`,
  );

  await fetch(`http://127.0.0.1:${debugPort}/json/activate/${pageTarget.id}`);
  const injectionProbe = await extensionSession.evaluate(`new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
      chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [0] },
        func: () => {
          document.documentElement.dataset.elementForgeInjectionProbe = "ready";
          return location.protocol;
        }
      }, (results) => {
        chrome.runtime.lastError
          ? reject(new Error(chrome.runtime.lastError.message))
          : resolve(results?.[0]?.result || null);
      });
    });
  })`);
  assert.equal(injectionProbe, "http:");
  assert.equal(
    await pageSession.evaluate(`document.documentElement.dataset.elementForgeInjectionProbe`),
    "ready",
  );
  const pickerResponse = await extensionSession.evaluate(`new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
      chrome.tabs.sendMessage(tab.id, { type: "element-forge:start-picker" }, (response) => {
        chrome.runtime.lastError ? reject(new Error(chrome.runtime.lastError.message)) : resolve(response);
      });
    });
  })`);
  assert.equal(pickerResponse.ok, true);
  await waitForPageCondition(
    pageSession,
    `document.querySelector('[data-element-forge-root="picker"]') !== null`,
  );
  const pickPoint = await pageSession.evaluate(`(() => {
    const rectangle = document.querySelector(".catalog-card").getBoundingClientRect();
    return { x: rectangle.left + rectangle.width / 2, y: rectangle.top + rectangle.height / 2 };
  })()`);
  await pageSession.send("Input.dispatchMouseEvent", {
    type: "mouseMoved",
    x: pickPoint.x,
    y: pickPoint.y,
  });
  await pageSession.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x: pickPoint.x,
    y: pickPoint.y,
    button: "left",
    clickCount: 1,
  });
  await pageSession.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x: pickPoint.x,
    y: pickPoint.y,
    button: "left",
    clickCount: 1,
  });
  await waitForPageCondition(
    pageSession,
    `(() => {
      const shadow = document.querySelector('[data-element-forge-root="picker"]')?.shadowRoot;
      return shadow?.querySelector(".panel")?.classList.contains("visible") &&
        shadow.querySelector('[name="selector"]').value.includes("catalog-card") &&
        shadow.querySelector('[data-scope="similar"]').getAttribute("aria-pressed") === "true" &&
        shadow.querySelector(".selector-meta").textContent.startsWith("3 matching") &&
        shadow.querySelectorAll(".match-highlight").length === 2 &&
        getComputedStyle(shadow.querySelector(".highlight")).display === "block";
    })()`,
  );
  const pickerTheme = await pageSession.evaluate(`(async () => {
    const shadow = document.querySelector('[data-element-forge-root="picker"]').shadowRoot;
    await document.fonts.ready;
    const logo = shadow.querySelector(".mark");
    const pickerTip = shadow.querySelector(".picker-tip");
    const actionSelect = shadow.querySelector('[name="action"]');
    const actionTrigger = shadow.querySelector("#ef-action-trigger");
    actionTrigger.click();
    await new Promise(requestAnimationFrame);
    const option = shadow.querySelector('.ef-select-option[data-value="restyle"]');
    const customMenuOpen = !shadow.querySelector(".ef-select-menu").hidden;
    const openedUp = actionTrigger.nextElementSibling.parentElement.classList.contains("open-up");
    const optionFont = getComputedStyle(option).fontFamily;
    option.click();
    await new Promise(requestAnimationFrame);
    const selectedRestyle = actionSelect.value === "restyle" &&
      !shadow.querySelector(".style-fields").hidden;
    const cssField = shadow.querySelector('[name="css"]');
    const prefilledCss = cssField.value;
    const cssEditorExpanded = cssField.clientHeight >= cssField.scrollHeight;
    const cssEditorHeight = cssField.getBoundingClientRect().height;
    const cssEditorOverflow = getComputedStyle(cssField).overflowY;
    actionSelect.value = "modify";
    actionSelect.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    const modifyMode = shadow.querySelector('[name="modifyMode"]');
    const attributeName = shadow.querySelector('[name="attributeName"]');
    const valueField = shadow.querySelector('[name="value"]');
    const valueLabel = shadow.querySelector("#ef-value-label");
    const prefilledText = valueField.value;
    const textLabel = valueLabel.textContent;
    modifyMode.value = "html";
    modifyMode.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    const prefilledHtml = valueField.value;
    const htmlLabel = valueLabel.textContent;
    modifyMode.value = "attribute";
    modifyMode.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    attributeName.value = "data-label";
    attributeName.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    const prefilledAttribute = valueField.value;
    const attributeLabel = valueLabel.textContent;
    modifyMode.value = "text";
    modifyMode.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    valueField.value = "Edited card one";
    valueField.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    modifyMode.value = "html";
    modifyMode.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    modifyMode.value = "text";
    modifyMode.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    return {
      fontFamily: getComputedStyle(shadow.querySelector(".panel")).fontFamily,
      visibleFonts: [...new Set(Array.from(shadow.querySelectorAll("*"))
        .filter((element) => getComputedStyle(element).display !== "none")
        .map((element) => getComputedStyle(element).fontFamily))],
      primaryColor: getComputedStyle(shadow.querySelector(".primary")).backgroundColor,
      pickerTipColor: getComputedStyle(pickerTip).backgroundColor,
      pickerTipFontSize: getComputedStyle(pickerTip).fontSize,
      pickerTipMinHeight: getComputedStyle(pickerTip).minHeight,
      logoLoaded: Boolean(logo?.complete && logo.naturalWidth > 0),
      nativeSelectHidden: actionSelect.hidden,
      customMenuOpen,
      openedUp,
      optionFont,
      loadedFontFaces: Array.from(document.fonts)
        .filter((face) => face.family.includes("Element Forge Space Grotesk") && face.status === "loaded")
        .length,
      selectedScope: shadow.querySelector('[data-scope="similar"]').getAttribute("aria-pressed"),
      selectorMatchCount: document.querySelectorAll(shadow.querySelector('[name="selector"]').value).length,
      highlightedMatchCount: shadow.querySelectorAll(".match-highlight").length +
        (getComputedStyle(shadow.querySelector(".highlight")).display === "block" ? 1 : 0),
      selectedRestyle,
      prefilledCss,
      cssEditorExpanded,
      cssEditorHeight,
      cssEditorOverflow,
      prefilledText,
      textLabel,
      prefilledHtml,
      htmlLabel,
      prefilledAttribute,
      attributeLabel,
      textDraftPreserved: valueField.value
    };
  })()`);
  assert.match(pickerTheme.fontFamily, /Space Grotesk/);
  assert.equal(
    pickerTheme.visibleFonts.every((font) => font.includes("Space Grotesk")),
    true,
    `Unexpected picker font stack: ${JSON.stringify(pickerTheme.visibleFonts)}`,
  );
  assert.equal(pickerTheme.primaryColor, "rgb(232, 93, 106)");
  assert.equal(pickerTheme.pickerTipColor, "rgb(216, 74, 88)");
  assert.equal(pickerTheme.pickerTipFontSize, "13px");
  assert.equal(pickerTheme.pickerTipMinHeight, "38px");
  assert.equal(pickerTheme.logoLoaded, true);
  assert.equal(pickerTheme.nativeSelectHidden, true);
  assert.equal(pickerTheme.customMenuOpen, true);
  assert.equal(pickerTheme.openedUp, true);
  assert.match(pickerTheme.optionFont, /Space Grotesk/);
  assert.equal(pickerTheme.loadedFontFaces, 5);
  assert.equal(pickerTheme.selectedScope, "true");
  assert.equal(pickerTheme.selectorMatchCount, 3);
  assert.equal(pickerTheme.highlightedMatchCount, 3);
  assert.equal(pickerTheme.selectedRestyle, true);
  assert.match(pickerTheme.prefilledCss, /color: #334455;/);
  assert.match(pickerTheme.prefilledCss, /font-size: 18px;/);
  assert.match(pickerTheme.prefilledCss, /font-weight: 600;/);
  assert.match(pickerTheme.prefilledCss, /border-radius: 12px;/);
  assert.equal(pickerTheme.cssEditorExpanded, true);
  assert.ok(pickerTheme.cssEditorHeight > 76);
  assert.equal(pickerTheme.cssEditorOverflow, "hidden");
  assert.equal(pickerTheme.prefilledText, "Card one");
  assert.equal(pickerTheme.textLabel, "Edit text");
  assert.equal(pickerTheme.prefilledHtml, "<strong>Card one</strong>");
  assert.equal(pickerTheme.htmlLabel, "Edit HTML");
  assert.equal(pickerTheme.prefilledAttribute, "First card");
  assert.equal(pickerTheme.attributeLabel, "Edit attribute value");
  assert.equal(pickerTheme.textDraftPreserved, "Edited card one");
  await pageSession.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await pageSession.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Escape",
    code: "Escape",
    windowsVirtualKeyCode: 27,
  });
  await waitForPageCondition(
    pageSession,
    `document.querySelector('[data-element-forge-root="picker"]') === null`,
  );

  await extensionSession.send("Page.reload", { ignoreCache: true });
  await waitFor(async () => extensionSession.evaluate(`
    document.querySelector("#domain")?.textContent === "127.0.0.1" &&
    document.querySelectorAll(".rule-card").length === 4
  `), { timeout: 8_000 });
  const previewAffordance = await extensionSession.evaluate(`({
    summaryTag: document.querySelector(".rule-summary")?.tagName,
    hint: document.querySelector(".preview-hint")?.textContent,
    title: document.querySelector(".rule-summary")?.title
  })`);
  assert.equal(previewAffordance.summaryTag, "BUTTON");
  assert.equal(previewAffordance.hint, "Show original");
  assert.equal(previewAffordance.title, "Show the original element on the page");

  await extensionSession.evaluate(`document.querySelector(".delete-rule").click()`);
  await waitFor(async () => extensionSession.evaluate(`
    !document.querySelector(".modal-layer")?.hidden
  `));
  await extensionSession.evaluate(`document.querySelector(".modal-confirm").click()`);
  await waitFor(async () => extensionSession.evaluate(`
    !document.querySelector("#notice")?.hidden &&
    document.querySelector("#notice")?.textContent === "Rule deleted."
  `));
  await waitFor(async () => extensionSession.evaluate(`
    document.querySelector("#notice")?.hidden &&
    document.querySelector("#notice")?.textContent === ""
  `), { timeout: 5_000 });
  await extensionSession.evaluate(`document.querySelector(".rule-summary").click()`);
  const cardClickPreview = await waitFor(async () => pageSession.evaluate(`(() => {
    const root = document.querySelector('[data-element-forge-root="rule-preview"]');
    if (!root) return null;
    return {
      banner: root.shadowRoot.querySelector(".preview-banner").textContent,
      outlines: root.shadowRoot.querySelectorAll(".preview-outline").length
    };
  })()`), { timeout: 5_000 });
  assert.match(cardClickPreview.banner, /Showing original/);
  assert.ok(cardClickPreview.outlines >= 1);

  console.log("Browser smoke test passed: rules, original previews, multi-match highlights, auto-dismiss notices, loaded fonts, vector icons, branded modal, adaptive dropdowns, prefilled editors, branding, and picker interactions.");
} finally {
  extensionSession?.close();
  pageSession?.close();
  await terminateProcessTree(chrome, browserProcessId);
  const serverClosed = new Promise((resolveClose) => fixtureServer.close(resolveClose));
  fixtureServer.closeAllConnections();
  await serverClosed;
  await rm(profileDirectory, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 250,
  });
}
