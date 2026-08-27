(function initializeStorage(globalScope) {
  "use strict";

  const { ACTIONS, MODIFY_MODES } = globalScope.ElementForgeConstants;
  const STORAGE_KEY = "elementForge.rules.v1";
  const VALID_ACTIONS = new Set(Object.values(ACTIONS));
  const VALID_MODIFY_MODES = new Set(Object.values(MODIFY_MODES));
  const ATTRIBUTE_NAME_PATTERN = /^[^\s"'<>\/=]+$/;
  let writeQueue = Promise.resolve();

  function makeId() {
    if (globalScope.crypto && typeof globalScope.crypto.randomUUID === "function") {
      return globalScope.crypto.randomUUID();
    }

    return `rule-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  function normalizePayload(action, payload) {
    const source = payload && typeof payload === "object" ? payload : {};

    if (action === ACTIONS.RESTYLE) {
      return { css: String(source.css || "").trim() };
    }

    if (action === ACTIONS.MODIFY) {
      const mode = VALID_MODIFY_MODES.has(source.mode)
        ? source.mode
        : MODIFY_MODES.TEXT;

      return {
        mode,
        value: String(source.value ?? ""),
        attributeName:
          mode === MODIFY_MODES.ATTRIBUTE
            ? String(source.attributeName || "").trim()
            : "",
      };
    }

    return {};
  }

  function normalizeRule(input) {
    const source = input && typeof input === "object" ? input : {};
    const action = VALID_ACTIONS.has(source.action) ? source.action : ACTIONS.HIDE;
    const now = new Date().toISOString();

    return {
      id: String(source.id || makeId()),
      domain: String(source.domain || "").trim().toLowerCase(),
      selector: String(source.selector || "").trim(),
      scope: source.scope === "similar" ? "similar" : "single",
      action,
      payload: normalizePayload(action, source.payload),
      enabled: source.enabled !== false,
      createdAt: String(source.createdAt || now),
      updatedAt: String(source.updatedAt || now),
    };
  }

  function validateRule(rule) {
    if (!rule.domain) {
      throw new Error("A domain is required.");
    }

    if (!rule.selector) {
      throw new Error("A CSS selector is required.");
    }

    if (rule.action === ACTIONS.RESTYLE && !rule.payload.css) {
      throw new Error("Enter at least one CSS declaration.");
    }

    if (
      rule.action === ACTIONS.MODIFY &&
      rule.payload.mode === MODIFY_MODES.ATTRIBUTE &&
      !ATTRIBUTE_NAME_PATTERN.test(rule.payload.attributeName)
    ) {
      throw new Error("Enter a valid attribute name to modify.");
    }

    return rule;
  }

  function getChromeStorage() {
    if (!globalScope.chrome || !globalScope.chrome.storage) {
      throw new Error("Extension storage is unavailable in this context.");
    }

    return globalScope.chrome.storage.local;
  }

  function readStorage() {
    return new Promise((resolve, reject) => {
      getChromeStorage().get(STORAGE_KEY, (result) => {
        const error = globalScope.chrome.runtime && globalScope.chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }

        const storedRules = Array.isArray(result[STORAGE_KEY]) ? result[STORAGE_KEY] : [];
        resolve(storedRules.map(normalizeRule));
      });
    });
  }

  function writeStorage(rules) {
    return new Promise((resolve, reject) => {
      getChromeStorage().set({ [STORAGE_KEY]: rules }, () => {
        const error = globalScope.chrome.runtime && globalScope.chrome.runtime.lastError;
        if (error) {
          reject(new Error(error.message));
          return;
        }

        resolve(rules);
      });
    });
  }

  function runExclusive(operation) {
    const result = writeQueue.then(operation, operation);
    writeQueue = result.catch(() => undefined);
    return result;
  }

  async function getAll() {
    return readStorage();
  }

  async function getForDomain(domain) {
    const normalizedDomain = String(domain || "").trim().toLowerCase();
    const rules = await readStorage();
    return rules.filter((rule) => rule.domain === normalizedDomain);
  }

  async function upsert(input) {
    const rule = validateRule(normalizeRule(input));
    rule.updatedAt = new Date().toISOString();

    return runExclusive(async () => {
      const rules = await readStorage();
      const existingIndex = rules.findIndex((candidate) => candidate.id === rule.id);

      if (existingIndex >= 0) {
        rule.createdAt = rules[existingIndex].createdAt;
        rules[existingIndex] = rule;
      } else {
        rules.push(rule);
      }

      await writeStorage(rules);
      return rule;
    });
  }

  async function remove(ruleId) {
    return runExclusive(async () => {
      const rules = await readStorage();
      const nextRules = rules.filter((rule) => rule.id !== ruleId);
      await writeStorage(nextRules);
      return nextRules.length !== rules.length;
    });
  }

  async function setEnabled(ruleId, enabled) {
    return runExclusive(async () => {
      const rules = await readStorage();
      const index = rules.findIndex((rule) => rule.id === ruleId);
      if (index < 0) {
        throw new Error("Rule not found.");
      }

      rules[index] = normalizeRule({
        ...rules[index],
        enabled: Boolean(enabled),
        updatedAt: new Date().toISOString(),
      });
      await writeStorage(rules);
      return rules[index];
    });
  }

  globalScope.ElementForgeStorage = Object.freeze({
    STORAGE_KEY,
    getAll,
    getForDomain,
    upsert,
    remove,
    setEnabled,
    normalizeRule,
    validateRule,
  });
})(globalThis);
