(function initializePopup(globalScope) {
  "use strict";

  const { ACTIONS, MODIFY_MODES, MESSAGE_TYPES } = globalScope.ElementForgeConstants;
  const storage = globalScope.ElementForgeStorage;
  const ATTRIBUTE_NAME_PATTERN = /^[^\s"'<>\/=]+$/;
  const ACTION_LABELS = Object.freeze({
    [ACTIONS.HIDE]: "Hide",
    [ACTIONS.REMOVE]: "Remove",
    [ACTIONS.RESTYLE]: "Restyle",
    [ACTIONS.MODIFY]: "Modify",
  });

  let activeTab = null;
  let currentDomain = "";
  let rules = [];
  let editingRuleId = null;
  let noticeTimer = null;

  const elements = {
    domain: document.querySelector("#domain"),
    pick: document.querySelector("#pick-element"),
    notice: document.querySelector("#notice"),
    list: document.querySelector("#rule-list"),
    count: document.querySelector("#rule-count"),
    empty: document.querySelector("#empty-state"),
    editor: document.querySelector("#editor"),
    selector: document.querySelector("#rule-selector"),
    action: document.querySelector("#rule-action"),
    styleEditor: document.querySelector("#style-editor"),
    css: document.querySelector("#rule-css"),
    modifyEditor: document.querySelector("#modify-editor"),
    modifyMode: document.querySelector("#rule-modify-mode"),
    attributeEditor: document.querySelector("#attribute-editor"),
    attribute: document.querySelector("#rule-attribute"),
    value: document.querySelector("#rule-value"),
    valueLabel: document.querySelector("#rule-value-label"),
    saveEdit: document.querySelector("#save-edit"),
  };

  function queryActiveTab() {
    return new Promise((resolve, reject) => {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(tabs[0] || null);
      });
    });
  }

  function sendToActiveTab(message) {
    return new Promise((resolve, reject) => {
      if (!activeTab || typeof activeTab.id !== "number") {
        reject(new Error("No active tab is available."));
        return;
      }

      chrome.tabs.sendMessage(activeTab.id, message, (response) => {
        if (chrome.runtime.lastError) {
          const error = new Error(chrome.runtime.lastError.message);
          error.isConnectionFailure = true;
          reject(error);
          return;
        }
        if (response && response.ok === false) {
          reject(new Error(response.error || "The page rejected the request."));
          return;
        }
        resolve(response);
      });
    });
  }

  function injectContentScripts() {
    return new Promise((resolve, reject) => {
      if (!activeTab || typeof activeTab.id !== "number") {
        reject(new Error("No active tab is available."));
        return;
      }

      const files = chrome.runtime.getManifest().content_scripts?.[0]?.js || [];
      if (!files.length) {
        reject(new Error("The extension content scripts are not configured."));
        return;
      }

      chrome.scripting.executeScript(
        {
          target: { tabId: activeTab.id, frameIds: [0] },
          files,
        },
        () => {
          if (chrome.runtime.lastError) {
            reject(new Error(chrome.runtime.lastError.message));
            return;
          }
          resolve();
        },
      );
    });
  }

  async function sendToActiveTabWithRecovery(message) {
    try {
      return await sendToActiveTab(message);
    } catch (error) {
      if (!error.isConnectionFailure || !currentDomain) {
        throw error;
      }
      await injectContentScripts();
      return sendToActiveTab(message);
    }
  }

  function getDomainFromTab(tab) {
    if (!tab || !tab.url) {
      return "";
    }

    try {
      const url = new URL(tab.url);
      return url.protocol === "http:" || url.protocol === "https:"
        ? url.hostname.toLowerCase()
        : "";
    } catch (_error) {
      return "";
    }
  }

  async function loadRules() {
    rules = currentDomain ? await storage.getForDomain(currentDomain) : [];
    rules.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    renderRules();
  }

  function renderRules() {
    elements.list.replaceChildren();
    elements.count.textContent = String(rules.length);
    elements.empty.hidden = rules.length !== 0;

    for (const rule of rules) {
      elements.list.append(createRuleCard(rule));
    }
  }

  function createRuleCard(rule) {
    const card = document.createElement("article");
    card.className = `rule-card${rule.enabled ? "" : " disabled"}`;

    const switchLabel = document.createElement("label");
    switchLabel.className = "switch";
    switchLabel.title = rule.enabled ? "Disable rule" : "Enable rule";
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = rule.enabled;
    toggle.setAttribute("aria-label", `${rule.enabled ? "Disable" : "Enable"} ${ACTION_LABELS[rule.action]} rule`);
    const track = document.createElement("span");
    track.className = "switch-track";
    switchLabel.append(toggle, track);

    const summary = document.createElement("button");
    summary.className = "rule-summary";
    summary.type = "button";
    summary.title = "Show the original element on the page";
    summary.setAttribute("aria-label", `Preview original ${ACTION_LABELS[rule.action]} rule`);
    const action = document.createElement("div");
    action.className = "rule-action";
    const dot = document.createElement("span");
    dot.className = "action-dot";
    const actionText = document.createElement("span");
    actionText.textContent = `${ACTION_LABELS[rule.action]}${
      rule.scope === "similar" ? " · Similar" : ""
    }`;
    action.append(dot, actionText);
    const selector = document.createElement("code");
    selector.className = "rule-selector";
    selector.title = rule.selector;
    selector.textContent = rule.selector;
    const previewHint = document.createElement("span");
    previewHint.className = "preview-hint";
    previewHint.textContent = "Show original";
    summary.append(action, selector, previewHint);

    const buttons = document.createElement("div");
    buttons.className = "rule-buttons";
    const editButton = document.createElement("button");
    editButton.className = "icon-button edit-rule";
    editButton.type = "button";
    editButton.title = "Edit rule";
    editButton.setAttribute("aria-label", "Edit rule");
    const editIcon = document.createElement("img");
    editIcon.src = chrome.runtime.getURL("src/assets/icons/pencil.svg");
    editIcon.alt = "";
    editButton.append(editIcon);
    const deleteButton = document.createElement("button");
    deleteButton.className = "icon-button delete-rule";
    deleteButton.type = "button";
    deleteButton.title = "Delete rule";
    deleteButton.setAttribute("aria-label", "Delete rule");
    const deleteIcon = document.createElement("img");
    deleteIcon.src = chrome.runtime.getURL("src/assets/icons/trash-xmark.svg");
    deleteIcon.alt = "";
    deleteButton.append(deleteIcon);
    buttons.append(editButton, deleteButton);

    toggle.addEventListener("change", () => toggleRule(rule, toggle));
    summary.addEventListener("click", () => previewSavedRule(rule, summary));
    editButton.addEventListener("click", () => openEditor(rule));
    deleteButton.addEventListener("click", () => deleteRule(rule, deleteButton));
    card.append(switchLabel, summary, buttons);
    return card;
  }

  async function previewSavedRule(rule, button) {
    button.disabled = true;
    try {
      await sendToActiveTabWithRecovery({
        type: MESSAGE_TYPES.PREVIEW_RULE,
        ruleId: rule.id,
      });
      globalScope.close();
    } catch (error) {
      button.disabled = false;
      showNotice(error.message || "Could not preview the original element.");
    }
  }

  async function toggleRule(rule, toggle) {
    toggle.disabled = true;
    try {
      await storage.setEnabled(rule.id, toggle.checked);
      await notifyRulesChanged();
      await loadRules();
      showNotice(toggle.checked ? "Rule enabled." : "Rule disabled.", true);
    } catch (error) {
      toggle.checked = !toggle.checked;
      toggle.disabled = false;
      showNotice(error.message);
    }
  }

  async function deleteRule(rule, button) {
    const confirmed = await globalScope.ElementForgeModal.confirm({
      title: "Delete this rule?",
      message: `The ${ACTION_LABELS[rule.action].toLowerCase()} rule for this site will be permanently removed.`,
      confirmLabel: "Delete rule",
    });
    if (!confirmed) {
      return;
    }

    button.disabled = true;
    try {
      await storage.remove(rule.id);
      if (editingRuleId === rule.id) {
        closeEditor();
      }
      await notifyRulesChanged();
      await loadRules();
      showNotice("Rule deleted.", true);
    } catch (error) {
      button.disabled = false;
      showNotice(error.message);
    }
  }

  function openEditor(rule) {
    editingRuleId = rule.id;
    elements.selector.value = rule.selector;
    elements.action.value = rule.action;
    elements.css.value = rule.payload.css || "";
    elements.modifyMode.value = rule.payload.mode || MODIFY_MODES.TEXT;
    elements.attribute.value = rule.payload.attributeName || "";
    elements.value.value = rule.payload.value || "";
    globalScope.ElementForgeCustomSelect.sync(document);
    elements.editor.hidden = false;
    updateEditorFields();
    elements.selector.focus();
    elements.editor.scrollIntoView({ block: "nearest" });
  }

  function closeEditor() {
    editingRuleId = null;
    elements.editor.hidden = true;
  }

  function updateEditorFields() {
    const action = elements.action.value;
    const modifyMode = elements.modifyMode.value;
    elements.styleEditor.hidden = action !== ACTIONS.RESTYLE;
    elements.modifyEditor.hidden = action !== ACTIONS.MODIFY;
    elements.attributeEditor.hidden =
      action !== ACTIONS.MODIFY || modifyMode !== MODIFY_MODES.ATTRIBUTE;
    if (action === ACTIONS.RESTYLE) {
      globalScope.requestAnimationFrame(resizeCssEditor);
    }

    if (modifyMode === MODIFY_MODES.HTML) {
      elements.valueLabel.textContent = "Edit HTML";
      elements.value.placeholder = "Edit the saved HTML";
    } else if (modifyMode === MODIFY_MODES.ATTRIBUTE) {
      elements.valueLabel.textContent = "Edit attribute value";
      elements.value.placeholder = "Edit the saved attribute value";
    } else {
      elements.valueLabel.textContent = "Edit text";
      elements.value.placeholder = "Edit the saved text";
    }
  }

  function resizeCssEditor() {
    if (elements.styleEditor.hidden) {
      return;
    }
    const maximumHeight = Math.max(160, Math.floor(globalScope.innerHeight * 0.42));
    elements.css.style.height = "auto";
    const contentHeight = elements.css.scrollHeight + 2;
    elements.css.style.height = `${Math.max(64, Math.min(contentHeight, maximumHeight))}px`;
    elements.css.style.overflowY = contentHeight > maximumHeight ? "auto" : "hidden";
  }

  function testSelectorSyntax(selector) {
    try {
      document.querySelector(selector);
      return true;
    } catch (_error) {
      return false;
    }
  }

  async function saveEdit() {
    const existing = rules.find((rule) => rule.id === editingRuleId);
    if (!existing) {
      showNotice("This rule no longer exists.");
      closeEditor();
      return;
    }

    const selector = elements.selector.value.trim();
    const action = elements.action.value;
    let payload = {};

    if (!selector || !testSelectorSyntax(selector)) {
      showNotice("Enter a valid CSS selector.");
      elements.selector.focus();
      return;
    }

    if (action === ACTIONS.RESTYLE) {
      const css = elements.css.value.trim();
      if (!css) {
        showNotice("Enter at least one CSS declaration.");
        elements.css.focus();
        return;
      }
      payload = { css };
    } else if (action === ACTIONS.MODIFY) {
      const mode = elements.modifyMode.value;
      const attributeName = elements.attribute.value.trim();
      if (mode === MODIFY_MODES.ATTRIBUTE && !ATTRIBUTE_NAME_PATTERN.test(attributeName)) {
        showNotice("Enter a valid attribute name.");
        elements.attribute.focus();
        return;
      }
      payload = { mode, attributeName, value: elements.value.value };
    }

    elements.saveEdit.disabled = true;
    try {
      await storage.upsert({ ...existing, selector, action, payload });
      await notifyRulesChanged();
      await loadRules();
      closeEditor();
      showNotice("Rule updated.", true);
    } catch (error) {
      showNotice(error.message);
    } finally {
      elements.saveEdit.disabled = false;
    }
  }

  async function notifyRulesChanged() {
    try {
      await sendToActiveTabWithRecovery({ type: MESSAGE_TYPES.RULES_CHANGED });
    } catch (_error) {
      // Storage remains the source of truth. A restricted or stale page will
      // receive the latest rules when it is next loaded.
    }
  }

  async function pickElement() {
    elements.pick.disabled = true;
    try {
      await sendToActiveTabWithRecovery({ type: MESSAGE_TYPES.START_PICKER });
      globalScope.close();
    } catch (_error) {
      elements.pick.disabled = false;
      showNotice("Element Forge cannot modify this browser-protected page.");
    }
  }

  function showNotice(message, success = false) {
    if (noticeTimer !== null) {
      globalScope.clearTimeout(noticeTimer);
    }
    elements.notice.textContent = message;
    elements.notice.classList.toggle("success", success);
    elements.notice.hidden = false;
    noticeTimer = globalScope.setTimeout(
      () => {
        elements.notice.hidden = true;
        elements.notice.textContent = "";
        elements.notice.classList.remove("success");
        noticeTimer = null;
      },
      success ? 2400 : 5000,
    );
  }

  async function initialize() {
    try {
      activeTab = await queryActiveTab();
      currentDomain = getDomainFromTab(activeTab);
      if (!currentDomain) {
        elements.domain.textContent = "Unavailable on this page";
        elements.pick.disabled = true;
        showNotice("Browser settings, extension pages, and other protected pages cannot be modified.");
        renderRules();
        return;
      }

      elements.domain.textContent = currentDomain;
      elements.domain.title = currentDomain;
      await loadRules();
    } catch (error) {
      elements.domain.textContent = "Could not load tab";
      elements.pick.disabled = true;
      showNotice(error.message);
    }
  }

  elements.pick.addEventListener("click", pickElement);
  elements.action.addEventListener("change", updateEditorFields);
  elements.modifyMode.addEventListener("change", updateEditorFields);
  elements.css.addEventListener("input", resizeCssEditor);
  elements.saveEdit.addEventListener("click", saveEdit);
  document.querySelector("#cancel-edit").addEventListener("click", closeEditor);
  document.querySelector("#close-editor").addEventListener("click", closeEditor);

  globalScope.ElementForgeCustomSelect.enhance(document);
  initialize();
})(globalThis);
