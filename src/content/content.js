(function initializeContentScript(globalScope) {
  "use strict";

  const { MESSAGE_TYPES } = globalScope.ElementForgeConstants;
  const storage = globalScope.ElementForgeStorage;
  const domain = globalScope.location.hostname.toLowerCase();
  const engine = new globalScope.ElementForgeRuleEngine(document);
  const rulePreview = new globalScope.ElementForgeRulePreview(document);
  let picker = null;
  let previewTimer = null;
  let reloadSequence = Promise.resolve();

  function clearRulePreview() {
    if (previewTimer !== null) {
      globalScope.clearTimeout(previewTimer);
      previewTimer = null;
    }
    rulePreview.stop();
  }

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
    clearRulePreview();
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
    await reloadRules();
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

  function previewRule(ruleId) {
    clearRulePreview();
    reloadSequence = reloadSequence
      .catch(() => undefined)
      .then(async () => {
        await waitForDocumentElement();
        await globalScope.ElementForgeFontLoader.ensureLoaded();
        const rules = await storage.getForDomain(domain);
        const rule = rules.find((candidate) => candidate.id === ruleId);
        if (!rule) {
          throw new Error("Rule not found.");
        }

        // Restore the page without any Element Forge effects so overlapping
        // rules cannot obscure the original target being previewed.
        engine.setRules([]);
        let matches;
        try {
          matches = Array.from(document.querySelectorAll(rule.selector));
        } catch (_error) {
          engine.setRules(rules);
          throw new Error("This rule has an invalid selector.");
        }
        if (!matches.length) {
          engine.setRules(rules);
          throw new Error("The original element is not currently available on this page.");
        }

        const actionLabel = rule.action.charAt(0).toUpperCase() + rule.action.slice(1);
        let matchCount;
        try {
          matchCount = rulePreview.show(
            matches,
            `Showing original ${actionLabel} rule · ${matches.length} match${matches.length === 1 ? "" : "es"}`,
          );
        } catch (error) {
          engine.setRules(rules);
          throw error;
        }
        previewTimer = globalScope.setTimeout(() => {
          previewTimer = null;
          rulePreview.stop();
          reloadRules().catch(() => undefined);
        }, 4200);
        return { rule, matchCount, duration: 4200 };
      });
    return reloadSequence;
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

    if (message.type === MESSAGE_TYPES.PREVIEW_RULE) {
      previewRule(String(message.ruleId || ""))
        .then(({ matchCount, duration }) => sendResponse({ ok: true, matchCount, duration }))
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
