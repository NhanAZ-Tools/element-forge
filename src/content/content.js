(function initializeContentScript(globalScope) {
  "use strict";

  const { MESSAGE_TYPES } = globalScope.ElementForgeConstants;
  const storage = globalScope.ElementForgeStorage;
  const domain = globalScope.location.hostname.toLowerCase();
  const engine = new globalScope.ElementForgeRuleEngine(document);
  let picker = null;
  let reloadSequence = Promise.resolve();

  function waitForDocumentElement() {
    if (document.documentElement) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        if (document.documentElement) {
          observer.disconnect();
          resolve();
        }
      });
      observer.observe(document, { childList: true });
    });
  }

  function reloadRules() {
    reloadSequence = reloadSequence
      .catch(() => undefined)
      .then(async () => {
        await waitForDocumentElement();
        const rules = await storage.getForDomain(domain);
        engine.setRules(rules);
        return rules;
      });
    return reloadSequence;
  }

  async function startPicker() {
    await waitForDocumentElement();
    await globalScope.ElementForgeFontLoader.ensureLoaded();
    if (!picker || picker.phase === "idle") {
      picker = new globalScope.ElementForgeVisualPicker({
        domain,
        onSave: async (draft) => {
          const savedRule = await storage.upsert(draft);
          await reloadRules();
          return savedRule;
        },
      });
    }
    picker.start();
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") {
      return undefined;
    }

    if (message.type === MESSAGE_TYPES.START_PICKER) {
      startPicker()
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }

    if (message.type === MESSAGE_TYPES.RULES_CHANGED) {
      reloadRules()
        .then((rules) => sendResponse({ ok: true, ruleCount: rules.length }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    }

    if (message.type === MESSAGE_TYPES.GET_STATUS) {
      sendResponse({ ok: true, domain, ...engine.getStatus() });
    }

    return undefined;
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes[storage.STORAGE_KEY]) {
      reloadRules().catch(() => undefined);
    }
  });

  reloadRules().catch((error) => {
    console.warn("Element Forge could not load rules:", error);
  });
})(globalThis);
