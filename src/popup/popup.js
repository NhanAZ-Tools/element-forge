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
          reject(new Error(chrome.runtime.lastError.message));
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

    const summary = document.createElement("div");
    summary.className = "rule-summary";
    const action = document.createElement("div");
    action.className = "rule-action";
    const dot = document.createElement("span");
    dot.className = "action-dot";
    const actionText = document.createElement("span");
    actionText.textContent = ACTION_LABELS[rule.action];
    action.append(dot, actionText);
    const selector = document.createElement("code");
    selector.className = "rule-selector";
    selector.title = rule.selector;
    selector.textContent = rule.selector;
    summary.append(action, selector);

    const buttons = document.createElement("div");
    buttons.className = "rule-buttons";
    const editButton = document.createElement("button");
    editButton.className = "icon-button edit-rule";
    editButton.type = "button";
    editButton.title = "Edit rule";
    editButton.setAttribute("aria-label", "Edit rule");
    editButton.textContent = "✎";
    const deleteButton = document.createElement("button");
    deleteButton.className = "icon-button delete-rule";
    deleteButton.type = "button";
    deleteButton.title = "Delete rule";
    deleteButton.setAttribute("aria-label", "Delete rule");
    deleteButton.textContent = "×";
    buttons.append(editButton, deleteButton);

    toggle.addEventListener("change", () => toggleRule(rule, toggle));
    editButton.addEventListener("click", () => openEditor(rule));
    deleteButton.addEventListener("click", () => deleteRule(rule, deleteButton));
    card.append(switchLabel, summary, buttons);
    return card;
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
    const confirmed = globalScope.confirm(`Delete this ${ACTION_LABELS[rule.action].toLowerCase()} rule?`);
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
    elements.styleEditor.hidden = action !== ACTIONS.RESTYLE;
    elements.modifyEditor.hidden = action !== ACTIONS.MODIFY;
    elements.attributeEditor.hidden =
      action !== ACTIONS.MODIFY || elements.modifyMode.value !== MODIFY_MODES.ATTRIBUTE;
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
      await sendToActiveTab({ type: MESSAGE_TYPES.RULES_CHANGED });
    } catch (_error) {
      // Storage remains the source of truth. A restricted or stale page will
      // receive the latest rules when it is next loaded.
    }
  }

  async function pickElement() {
    elements.pick.disabled = true;
    try {
      await sendToActiveTab({ type: MESSAGE_TYPES.START_PICKER });
      globalScope.close();
    } catch (_error) {
      elements.pick.disabled = false;
      showNotice("Element Forge cannot access this page. On a normal website, refresh the tab once after installing the extension and try again.");
    }
  }

  function showNotice(message, success = false) {
    elements.notice.textContent = message;
    elements.notice.classList.toggle("success", success);
    elements.notice.hidden = false;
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
  elements.saveEdit.addEventListener("click", saveEdit);
  document.querySelector("#cancel-edit").addEventListener("click", closeEditor);
  document.querySelector("#close-editor").addEventListener("click", closeEditor);

  initialize();
})(globalThis);
