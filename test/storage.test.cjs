const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const projectRoot = resolve(__dirname, "..");

function createContext(initialRules = []) {
  let storedRules = structuredClone(initialRules);
  const context = vm.createContext({
    console,
    crypto: webcrypto,
    Date,
    Math,
    setTimeout,
    clearTimeout,
    chrome: {
      runtime: { lastError: null },
      storage: {
        local: {
          get(key, callback) {
            callback({ [key]: structuredClone(storedRules) });
          },
          set(value, callback) {
            storedRules = structuredClone(value["elementForge.rules.v1"]);
            callback();
          },
        },
      },
    },
  });
  context.globalThis = context;

  for (const relativePath of ["src/shared/constants.js", "src/shared/storage.js"]) {
    const source = readFileSync(resolve(projectRoot, relativePath), "utf8");
    new vm.Script(source, { filename: relativePath }).runInContext(context);
  }

  return context;
}

test("normalizes a restyle rule without losing CSS", () => {
  const context = createContext();
  const normalized = context.ElementForgeStorage.normalizeRule({
    domain: " Example.COM ",
    selector: " .promo ",
    action: "restyle",
    payload: { css: " color: red; " },
  });

  assert.equal(normalized.domain, "example.com");
  assert.equal(normalized.selector, ".promo");
  assert.equal(normalized.payload.css, "color: red;");
  assert.equal(normalized.enabled, true);
  assert.equal(normalized.scope, "single");

  const similar = context.ElementForgeStorage.normalizeRule({
    domain: "example.com",
    selector: ".card",
    action: "hide",
    scope: "similar",
  });
  assert.equal(similar.scope, "similar");
});

test("stores, filters, toggles, and removes rules by domain", async () => {
  const context = createContext();
  const api = context.ElementForgeStorage;
  const first = await api.upsert({
    domain: "example.com",
    selector: "#ad",
    action: "hide",
  });
  await api.upsert({
    domain: "news.example",
    selector: ".ticker",
    action: "remove",
  });

  assert.equal((await api.getAll()).length, 2);
  assert.equal((await api.getForDomain("EXAMPLE.COM")).length, 1);

  const disabled = await api.setEnabled(first.id, false);
  assert.equal(disabled.enabled, false);
  assert.equal((await api.getForDomain("example.com"))[0].enabled, false);

  assert.equal(await api.remove(first.id), true);
  assert.equal((await api.getForDomain("example.com")).length, 0);
  assert.equal((await api.getForDomain("news.example")).length, 1);
});

test("rejects incomplete restyle and attribute rules", () => {
  const context = createContext();
  const api = context.ElementForgeStorage;

  assert.throws(
    () =>
      api.validateRule(
        api.normalizeRule({
          domain: "example.com",
          selector: ".card",
          action: "restyle",
        }),
      ),
    /CSS declaration/,
  );

  assert.throws(
    () =>
      api.validateRule(
        api.normalizeRule({
          domain: "example.com",
          selector: "a",
          action: "modify",
          payload: { mode: "attribute", value: "new" },
        }),
      ),
    /attribute name/,
  );
});
