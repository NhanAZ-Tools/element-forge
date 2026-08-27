(function initializePicker(globalScope) {
  "use strict";

  const { ACTIONS, MODIFY_MODES } = globalScope.ElementForgeConstants;
  const ATTRIBUTE_NAME_PATTERN = /^[^\s"'<>\/=]+$/;
  const EDITABLE_STYLE_PROPERTIES = [
    "color",
    "background-color",
    "background-image",
    "font-family",
    "font-size",
    "font-weight",
    "line-height",
    "letter-spacing",
    "text-align",
    "text-decoration-line",
    "text-transform",
    "border-radius",
    "box-shadow",
    "opacity",
    "transform",
    "filter",
    "margin",
    "padding",
  ];

  function formatColor(value) {
    const match = String(value).match(
      /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i,
    );
    if (!match || (match[4] !== undefined && Number(match[4]) !== 1)) {
      return value;
    }
    return `#${match
      .slice(1, 4)
      .map((channel) => Number(channel).toString(16).padStart(2, "0"))
      .join("")}`;
  }

  function shouldIncludeStyle(property, value) {
    if (!value) {
      return false;
    }
    if (property === "background-color") {
      return value !== "rgba(0, 0, 0, 0)" && value !== "transparent";
    }
    if (["background-image", "box-shadow", "transform", "filter"].includes(property)) {
      return value !== "none";
    }
    if (property === "opacity") {
      return value !== "1";
    }
    if (["letter-spacing", "text-decoration-line", "text-transform"].includes(property)) {
      return value !== "normal" && value !== "none";
    }
    if (property === "border-radius") {
      return !value.split(/\s+/).every((part) => part === "0px");
    }
    if (property === "margin" || property === "padding") {
      return !value.split(/\s+/).every((part) => part === "0px");
    }
    return true;
  }

  function buildEditableCssSnapshot(element) {
    if (!(element instanceof globalScope.Element)) {
      return "";
    }

    const declarations = new Map();
    for (let index = 0; index < element.style.length; index += 1) {
      const property = element.style.item(index);
      const value = element.style.getPropertyValue(property).trim();
      const priority = element.style.getPropertyPriority(property);
      declarations.set(property, `${value}${priority ? " !important" : ""}`);
    }

    const computed = globalScope.getComputedStyle(element);
    for (const property of EDITABLE_STYLE_PROPERTIES) {
      if (declarations.has(property)) {
        continue;
      }
      let value = computed.getPropertyValue(property).trim();
      if (!shouldIncludeStyle(property, value)) {
        continue;
      }
      if (property === "color" || property.endsWith("-color")) {
        value = formatColor(value);
      }
      declarations.set(property, value);
    }

    const borderValues = ["top", "right", "bottom", "left"].map((side) => {
      return computed.getPropertyValue(`border-${side}`).trim();
    });
    const visibleBorders = borderValues.map((value) => value && !/^0px\s+(none|hidden)/.test(value));
    if (!declarations.has("border") && visibleBorders.some(Boolean)) {
      if (visibleBorders.every(Boolean) && borderValues.every((value) => value === borderValues[0])) {
        declarations.set("border", borderValues[0]);
      } else {
        ["top", "right", "bottom", "left"].forEach((side, index) => {
          if (visibleBorders[index] && !declarations.has(`border-${side}`)) {
            declarations.set(`border-${side}`, borderValues[index]);
          }
        });
      }
    }

    return Array.from(declarations, ([property, value]) => `${property}: ${value};`).join("\n");
  }

  class VisualPicker {
    constructor({ domain, onSave }) {
      this.domain = domain;
      this.onSave = onSave;
      this.host = null;
      this.shadow = null;
      this.overlay = null;
      this.overlayLabel = null;
      this.matchOverlays = [];
      this.panel = null;
      this.customSelects = [];
      this.selectedElement = null;
      this.selectorOptions = null;
      this.selectedScope = "single";
      this.modifyDrafts = null;
      this.currentModifyMode = MODIFY_MODES.TEXT;
      this.currentAttributeName = "";
      this.hoveredElement = null;
      this.phase = "idle";
      this.boundMove = this.handlePointerMove.bind(this);
      this.boundClick = this.handleClick.bind(this);
      this.boundKeydown = this.handleKeydown.bind(this);
      this.boundViewportChange = this.handleViewportChange.bind(this);
    }

    start() {
      if (this.phase !== "idle") {
        this.beginPicking();
        return;
      }

      this.mount();
      document.addEventListener("mousemove", this.boundMove, true);
      document.addEventListener("click", this.boundClick, true);
      document.addEventListener("keydown", this.boundKeydown, true);
      globalScope.addEventListener("scroll", this.boundViewportChange, true);
      globalScope.addEventListener("resize", this.boundViewportChange, true);
      this.beginPicking();
    }

    mount() {
      const logoUrl = chrome.runtime.getURL("src/assets/pen-square.svg");
      this.host = document.createElement("div");
      this.host.dataset.elementForgeRoot = "picker";
      this.host.style.setProperty("all", "initial", "important");
      this.host.style.setProperty("position", "fixed", "important");
      this.host.style.setProperty("inset", "0", "important");
      this.host.style.setProperty("width", "0", "important");
      this.host.style.setProperty("height", "0", "important");
      this.host.style.setProperty("z-index", "2147483647", "important");
      this.host.style.setProperty("pointer-events", "none", "important");
      this.shadow = this.host.attachShadow({ mode: "open" });
      this.shadow.innerHTML = `
        <style>
          :host { all: initial; color-scheme: light; }
          * { box-sizing: border-box; font-family: "Element Forge Space Grotesk", sans-serif; }
          .highlight {
            position: fixed;
            z-index: 2147483646;
            display: none;
            pointer-events: none;
            border: 2px solid #e85d6a;
            background: rgba(232, 93, 106, .14);
            border-radius: 6px;
            box-shadow: 0 0 0 1px rgba(255, 255, 255, .9) inset;
          }
          .highlight-label {
            position: absolute;
            left: -2px;
            bottom: calc(100% + 5px);
            max-width: min(520px, 90vw);
            overflow: hidden;
            padding: 5px 8px;
            color: #fff;
            background: #d84a58;
            border-radius: 5px;
            font: 600 11px/1.25 "Element Forge Space Grotesk", sans-serif;
            text-overflow: ellipsis;
            white-space: nowrap;
          }
          .match-highlight {
            position: fixed;
            z-index: 2147483645;
            display: none;
            pointer-events: none;
            border: 2px solid #e85d6a;
            background: rgba(232, 93, 106, .1);
            border-radius: 6px;
            box-shadow: 0 0 0 1px rgba(255, 255, 255, .86) inset;
          }
          .panel {
            position: fixed;
            right: 18px;
            bottom: 18px;
            z-index: 2147483647;
            display: none;
            width: min(390px, calc(100vw - 36px));
            max-height: calc(100vh - 36px);
            overflow: auto;
            padding: 18px;
            color: #2d1f22;
            background: #fffafa;
            border: 1px solid #f0d8db;
            border-radius: 16px;
            box-shadow: 0 22px 60px rgba(92, 42, 50, .24);
            font: 400 13px/1.45 "Element Forge Space Grotesk", sans-serif;
            pointer-events: auto;
          }
          .panel.visible { display: block; }
          .brand { display: flex; align-items: center; gap: 9px; margin-bottom: 4px; }
          .mark {
            width: 28px;
            height: 28px;
            filter: drop-shadow(0 5px 8px rgba(216, 74, 88, .2));
          }
          h1 { margin: 0; font-size: 16px; line-height: 1.2; }
          .domain { margin: 0 0 14px 37px; color: #806b70; font-size: 11px; }
          label { display: block; margin: 11px 0 5px; color: #594045; font-size: 12px; font-weight: 650; }
          input, select, textarea {
            width: 100%;
            margin: 0;
            padding: 9px 10px;
            color: #342327;
            background: #fff7f8;
            border: 1px solid #ead1d5;
            border-radius: 10px;
            outline: none;
            font: inherit;
          }
          textarea { min-height: 76px; resize: vertical; font-family: "Element Forge Space Grotesk", sans-serif; }
          textarea[name="css"] { overflow-y: hidden; resize: none; }
          input:focus, select:focus, textarea:focus { border-color: #e85d6a; box-shadow: 0 0 0 3px rgba(232, 93, 106, .12); }
          .selector-meta { min-height: 18px; margin-top: 4px; color: #806b70; font-size: 11px; }
          .scope-options {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 6px;
            margin-top: 5px;
          }
          .scope-option {
            display: flex;
            min-height: 38px;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
            padding: 8px 9px;
            color: #725a5f;
            background: #fff7f8;
            border: 1px solid #ead1d5;
            border-radius: 10px;
            font: 600 11px/1.2 "Element Forge Space Grotesk", sans-serif;
            text-align: left;
          }
          .scope-option:hover { border-color: #e6bbc0; background: #fff2f4; }
          .scope-option[aria-pressed="true"] {
            color: #bd3947;
            background: #ffe8eb;
            border-color: #e85d6a;
            box-shadow: 0 0 0 2px rgba(232, 93, 106, .1);
          }
          .scope-count {
            min-width: 20px;
            padding: 2px 6px;
            color: inherit;
            background: rgba(255, 255, 255, .72);
            border-radius: 999px;
            font-size: 10px;
            text-align: center;
          }
          .hint { margin: 5px 0 0; color: #806b70; font-size: 11px; }
          .fields[hidden] { display: none; }
          .actions { display: flex; gap: 8px; margin-top: 16px; }
          button {
            min-height: 36px;
            padding: 8px 12px;
            border: 0;
            border-radius: 10px;
            cursor: pointer;
            font: 650 12px/1 "Element Forge Space Grotesk", sans-serif;
          }
          button.primary { flex: 1; color: #fff; background: #e85d6a; }
          button.primary:hover { background: #d84a58; }
          button.secondary { color: #6f555a; background: #f8e9eb; }
          button:disabled { cursor: wait; opacity: .6; }
          .status { min-height: 18px; margin-top: 9px; color: #b42318; font-size: 11px; }
          .status.success { color: #087443; }
          .picker-tip {
            position: fixed;
            left: 50%;
            top: 14px;
            z-index: 2147483647;
            display: none;
            min-height: 38px;
            align-items: center;
            padding: 9px 15px;
            color: #fff;
            background: #d84a58;
            border: 1px solid rgba(255, 255, 255, .32);
            border-radius: 999px;
            box-shadow: 0 8px 22px rgba(179, 49, 63, .3);
            font: 650 13px/1.25 "Element Forge Space Grotesk", sans-serif;
            pointer-events: none;
            transform: translateX(-50%);
          }
          .picker-tip.visible { display: flex; }
          select[hidden], .ef-select-menu[hidden] { display: none !important; }
          .ef-select { position: relative; width: 100%; }
          .ef-select-trigger {
            display: flex;
            width: 100%;
            min-height: 38px;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            padding: 9px 10px;
            color: #342327;
            background: #fff7f8;
            border: 1px solid #ead1d5;
            border-radius: 10px;
            outline: none;
            font: 500 13px/1.35 "Element Forge Space Grotesk", sans-serif;
            text-align: left;
          }
          .ef-select-trigger:hover { border-color: #e6bbc0; background: #fff2f4; }
          .ef-select-trigger:focus-visible, .ef-select.open .ef-select-trigger {
            border-color: #e85d6a;
            box-shadow: 0 0 0 3px rgba(232, 93, 106, .12);
          }
          .ef-select-value { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          .ef-select-chevron {
            display: block;
            width: 12px;
            height: 12px;
            flex: 0 0 12px;
            transition: transform .16s ease;
          }
          .ef-select.open .ef-select-chevron { transform: rotate(180deg); }
          .ef-select-menu {
            position: absolute;
            top: calc(100% + 6px);
            right: 0;
            left: 0;
            z-index: 20;
            display: grid;
            gap: 3px;
            overflow-y: auto;
            overscroll-behavior: contain;
            padding: 5px;
            background: #fffdfd;
            border: 1px solid #edcfd3;
            border-radius: 12px;
            box-shadow: 0 14px 34px rgba(88, 38, 47, .18);
          }
          .ef-select.open-up .ef-select-menu { top: auto; bottom: calc(100% + 6px); }
          .ef-select-option {
            width: 100%;
            min-height: 34px;
            padding: 8px 10px;
            color: #50373c;
            background: transparent;
            border: 0;
            border-radius: 8px;
            outline: none;
            font: 500 12px/1.35 "Element Forge Space Grotesk", sans-serif;
            text-align: left;
          }
          .ef-select-option:hover, .ef-select-option:focus-visible { background: #fff0f2; }
          .ef-select-option.selected { color: #bd3947; background: #ffe3e6; font-weight: 600; }
        </style>
        <div class="highlight"><div class="highlight-label"></div></div>
        <div class="match-highlights"></div>
        <div class="picker-tip">Click an element to forge a rule · Esc to cancel</div>
        <section class="panel" role="dialog" aria-label="Create element rule">
          <div class="brand"><img class="mark" src="${logoUrl}" alt=""><h1>Forge a rule</h1></div>
          <p class="domain"></p>
          <label for="ef-selector">CSS selector</label>
          <input id="ef-selector" name="selector" spellcheck="false" autocomplete="off">
          <div class="selector-meta" aria-live="polite"></div>
          <label>Apply to</label>
          <div class="scope-options" role="group" aria-label="Rule scope">
            <button class="scope-option" type="button" data-scope="single" aria-pressed="true">
              <span>This element</span><span class="scope-count">1</span>
            </button>
            <button class="scope-option" type="button" data-scope="similar" aria-pressed="false">
              <span>Similar elements</span><span class="scope-count">1</span>
            </button>
          </div>
          <label for="ef-action">Action</label>
          <select id="ef-action" name="action">
            <option value="hide">Hide visually</option>
            <option value="remove">Remove from the page</option>
            <option value="restyle">Restyle with CSS</option>
            <option value="modify">Modify content or attribute</option>
          </select>
          <div class="fields style-fields" hidden>
            <label for="ef-css">Edit CSS declarations</label>
            <textarea id="ef-css" name="css" placeholder="color: #e85d6a;\nfont-weight: 700;"></textarea>
            <p class="hint">Current visual styles are filled from the selected element. Edit declarations only; the selector is handled automatically.</p>
          </div>
          <div class="fields modify-fields" hidden>
            <label for="ef-modify-mode">What to modify</label>
            <select id="ef-modify-mode" name="modifyMode">
              <option value="text">Text content</option>
              <option value="html">Inner HTML</option>
              <option value="attribute">Attribute</option>
            </select>
            <div class="attribute-field" hidden>
              <label for="ef-attribute">Attribute name</label>
              <input id="ef-attribute" name="attributeName" spellcheck="false" placeholder="title">
            </div>
            <label id="ef-value-label" for="ef-value">Edit text</label>
            <textarea id="ef-value" name="value" placeholder="Edit the current text"></textarea>
          </div>
          <div class="actions">
            <button class="secondary pick-again" type="button">Pick again</button>
            <button class="secondary cancel" type="button">Cancel</button>
            <button class="primary save" type="button">Save rule</button>
          </div>
          <div class="status" aria-live="polite"></div>
        </section>
      `;

      document.documentElement.append(this.host);
      this.overlay = this.shadow.querySelector(".highlight");
      this.overlayLabel = this.shadow.querySelector(".highlight-label");
      this.panel = this.shadow.querySelector(".panel");
      this.shadow.querySelector(".domain").textContent = this.domain;
      this.shadow.querySelector(".pick-again").addEventListener("click", () => this.beginPicking());
      this.shadow.querySelector(".cancel").addEventListener("click", () => this.stop());
      this.shadow.querySelector(".save").addEventListener("click", () => this.saveRule());
      this.shadow.querySelector('[name="action"]').addEventListener("change", () => this.updateFields());
      this.shadow
        .querySelector('[name="css"]')
        .addEventListener("input", () => this.resizeCssEditor());
      this.shadow
        .querySelector('[name="modifyMode"]')
        .addEventListener("change", () => this.handleModifyModeChange());
      this.shadow
        .querySelector('[name="attributeName"]')
        .addEventListener("input", () => this.handleAttributeNameInput());
      this.shadow
        .querySelector('[name="value"]')
        .addEventListener("input", () => this.saveCurrentModifyDraft());
      this.shadow.querySelector('[name="selector"]').addEventListener("input", () => {
        this.updateMatchCount();
        this.renderMatchHighlights();
      });
      for (const scopeButton of this.shadow.querySelectorAll(".scope-option")) {
        scopeButton.addEventListener("click", () => this.selectScope(scopeButton.dataset.scope));
      }
      this.customSelects = globalScope.ElementForgeCustomSelect.enhance(this.shadow);
    }

    beginPicking() {
      for (const customSelect of this.customSelects) {
        customSelect.close();
      }
      this.phase = "picking";
      this.selectedElement = null;
      this.selectorOptions = null;
      this.modifyDrafts = null;
      this.hoveredElement = null;
      this.panel.classList.remove("visible");
      this.shadow.querySelector(".picker-tip").classList.add("visible");
      this.overlay.style.display = "none";
      this.clearMatchHighlights();
      this.setStatus("");
    }

    handlePointerMove(event) {
      if (this.phase !== "picking" || this.isUiEvent(event)) {
        return;
      }

      const candidate = event.target;
      if (!(candidate instanceof Element) || candidate === this.hoveredElement) {
        return;
      }

      this.hoveredElement = candidate;
      this.highlight(candidate);
    }

    handleClick(event) {
      if (this.isUiEvent(event)) {
        return;
      }

      if (this.phase === "editor") {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }

      if (this.phase !== "picking" || !(event.target instanceof Element)) {
        return;
      }

      event.preventDefault();
      event.stopImmediatePropagation();
      this.selectedElement = event.target;
      this.phase = "editor";
      this.shadow.querySelector(".picker-tip").classList.remove("visible");
      this.showEditor();
    }

    handleKeydown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        const openSelects = this.customSelects.filter((customSelect) => customSelect.isOpen);
        if (openSelects.length) {
          event.stopImmediatePropagation();
          for (const customSelect of openSelects) {
            customSelect.close({ restoreFocus: true });
          }
          return;
        }
        this.stop();
      }
    }

    handleViewportChange() {
      if (this.phase === "editor") {
        this.renderMatchHighlights();
      } else if (this.hoveredElement?.isConnected) {
        this.highlight(this.hoveredElement);
      }
      if (this.phase === "editor") {
        this.resizeCssEditor();
      }
    }

    isUiEvent(event) {
      return event.composedPath().includes(this.host);
    }

    highlight(element, label = "") {
      const rectangle = element.getBoundingClientRect();
      this.overlay.style.display = "block";
      this.overlay.style.left = `${Math.max(0, rectangle.left)}px`;
      this.overlay.style.top = `${Math.max(0, rectangle.top)}px`;
      this.overlay.style.width = `${Math.max(0, rectangle.width)}px`;
      this.overlay.style.height = `${Math.max(0, rectangle.height)}px`;
      this.overlayLabel.textContent = label || this.describeElement(element);

      if (rectangle.top < 34) {
        this.overlayLabel.style.bottom = "auto";
        this.overlayLabel.style.top = "calc(100% + 5px)";
      } else {
        this.overlayLabel.style.top = "auto";
        this.overlayLabel.style.bottom = "calc(100% + 5px)";
      }
    }

    describeElement(element) {
      const id = element.id ? `#${element.id}` : "";
      const classes = Array.from(element.classList || [])
        .slice(0, 2)
        .map((name) => `.${name}`)
        .join("");
      return `${element.localName}${id}${classes}`;
    }

    showEditor() {
      let exactSelector;
      let similarSelector;
      try {
        exactSelector = globalScope.ElementForgeSelector.generateSelector(this.selectedElement);
        similarSelector = globalScope.ElementForgeSelector.generateSimilarSelector(this.selectedElement);
      } catch (_error) {
        exactSelector = this.selectedElement.localName;
        similarSelector = exactSelector;
      }

      const exactCount = globalScope.ElementForgeSelector.countMatches(exactSelector).count;
      const similarCount = globalScope.ElementForgeSelector.countMatches(similarSelector).count;
      this.selectorOptions = {
        single: { selector: exactSelector, count: exactCount },
        similar: { selector: similarSelector, count: similarCount },
      };
      this.selectedScope = similarCount > 1 ? "similar" : "single";

      this.shadow.querySelector('[name="action"]').value = ACTIONS.HIDE;
      this.shadow.querySelector('[name="css"]').value = buildEditableCssSnapshot(
        this.selectedElement,
      );
      this.shadow.querySelector('[name="modifyMode"]').value = MODIFY_MODES.TEXT;
      this.shadow.querySelector('[name="attributeName"]').value = "";
      this.resetModifyEditor();
      this.selectScope(this.selectedScope);
      globalScope.ElementForgeCustomSelect.sync(this.shadow);
      this.panel.classList.add("visible");
      this.updateFields();
      this.updateMatchCount();
      this.renderMatchHighlights();
    }

    selectScope(scope) {
      if (!this.selectorOptions?.[scope]) {
        return;
      }
      this.selectedScope = scope;
      this.shadow.querySelector('[name="selector"]').value = this.selectorOptions[scope].selector;
      for (const button of this.shadow.querySelectorAll(".scope-option")) {
        const buttonScope = button.dataset.scope;
        button.setAttribute("aria-pressed", String(buttonScope === scope));
        button.querySelector(".scope-count").textContent = this.selectorOptions[buttonScope].count;
      }
      this.updateMatchCount();
      this.renderMatchHighlights();
    }

    clearMatchHighlights() {
      for (const overlay of this.matchOverlays) {
        overlay.remove();
      }
      this.matchOverlays = [];
    }

    renderMatchHighlights() {
      if (this.phase !== "editor" || !this.shadow) {
        return;
      }
      this.clearMatchHighlights();
      const selector = this.shadow.querySelector('[name="selector"]').value.trim();
      let matches;
      try {
        matches = Array.from(document.querySelectorAll(selector)).slice(0, 500);
      } catch (_error) {
        this.overlay.style.display = "none";
        return;
      }
      if (!matches.length) {
        this.overlay.style.display = "none";
        return;
      }

      const anchor = matches.includes(this.selectedElement) ? this.selectedElement : matches[0];
      this.highlight(
        anchor,
        `${this.describeElement(anchor)} · ${matches.length} match${matches.length === 1 ? "" : "es"}`,
      );
      const container = this.shadow.querySelector(".match-highlights");
      for (const element of matches) {
        if (element === anchor || !element.isConnected) {
          continue;
        }
        const rectangle = element.getBoundingClientRect();
        if (rectangle.width <= 0 || rectangle.height <= 0) {
          continue;
        }
        const overlay = document.createElement("div");
        overlay.className = "match-highlight";
        overlay.style.display = "block";
        overlay.style.left = `${rectangle.left}px`;
        overlay.style.top = `${rectangle.top}px`;
        overlay.style.width = `${rectangle.width}px`;
        overlay.style.height = `${rectangle.height}px`;
        container.append(overlay);
        this.matchOverlays.push(overlay);
      }
    }

    resetModifyEditor() {
      this.currentModifyMode = MODIFY_MODES.TEXT;
      this.currentAttributeName = "";
      this.modifyDrafts = {
        [MODIFY_MODES.TEXT]: this.selectedElement?.textContent ?? "",
        [MODIFY_MODES.HTML]: this.selectedElement?.innerHTML ?? "",
        [MODIFY_MODES.ATTRIBUTE]: new Map(),
      };
      this.loadCurrentModifyDraft();
    }

    saveCurrentModifyDraft() {
      if (!this.modifyDrafts) {
        return;
      }
      const value = this.shadow.querySelector('[name="value"]').value;
      if (this.currentModifyMode === MODIFY_MODES.ATTRIBUTE) {
        this.modifyDrafts[MODIFY_MODES.ATTRIBUTE].set(this.currentAttributeName, value);
      } else {
        this.modifyDrafts[this.currentModifyMode] = value;
      }
    }

    loadCurrentModifyDraft() {
      if (!this.modifyDrafts) {
        return;
      }

      const valueField = this.shadow.querySelector('[name="value"]');
      const valueLabel = this.shadow.querySelector("#ef-value-label");
      if (this.currentModifyMode === MODIFY_MODES.TEXT) {
        valueLabel.textContent = "Edit text";
        valueField.placeholder = "Edit the current text";
        valueField.value = this.modifyDrafts[MODIFY_MODES.TEXT];
        return;
      }
      if (this.currentModifyMode === MODIFY_MODES.HTML) {
        valueLabel.textContent = "Edit HTML";
        valueField.placeholder = "Edit the current HTML";
        valueField.value = this.modifyDrafts[MODIFY_MODES.HTML];
        return;
      }

      valueLabel.textContent = "Edit attribute value";
      valueField.placeholder = this.currentAttributeName
        ? `Edit the current ${this.currentAttributeName} value`
        : "Enter an attribute name first";
      if (!this.currentAttributeName) {
        valueField.value = "";
        return;
      }
      const attributeDrafts = this.modifyDrafts[MODIFY_MODES.ATTRIBUTE];
      if (!attributeDrafts.has(this.currentAttributeName)) {
        attributeDrafts.set(
          this.currentAttributeName,
          this.selectedElement?.getAttribute(this.currentAttributeName) ?? "",
        );
      }
      valueField.value = attributeDrafts.get(this.currentAttributeName);
    }

    handleModifyModeChange() {
      this.saveCurrentModifyDraft();
      this.currentModifyMode = this.shadow.querySelector('[name="modifyMode"]').value;
      this.currentAttributeName = this.shadow
        .querySelector('[name="attributeName"]')
        .value.trim();
      this.loadCurrentModifyDraft();
      this.updateFields();
    }

    handleAttributeNameInput() {
      if (this.currentModifyMode !== MODIFY_MODES.ATTRIBUTE) {
        return;
      }
      this.saveCurrentModifyDraft();
      this.currentAttributeName = this.shadow
        .querySelector('[name="attributeName"]')
        .value.trim();
      this.loadCurrentModifyDraft();
    }

    updateFields() {
      const action = this.shadow.querySelector('[name="action"]').value;
      const modifyMode = this.shadow.querySelector('[name="modifyMode"]').value;
      this.shadow.querySelector(".style-fields").hidden = action !== ACTIONS.RESTYLE;
      this.shadow.querySelector(".modify-fields").hidden = action !== ACTIONS.MODIFY;
      this.shadow.querySelector(".attribute-field").hidden =
        action !== ACTIONS.MODIFY || modifyMode !== MODIFY_MODES.ATTRIBUTE;
      if (action === ACTIONS.RESTYLE) {
        globalScope.requestAnimationFrame(() => this.resizeCssEditor());
      }
    }

    resizeCssEditor() {
      const field = this.shadow?.querySelector('[name="css"]');
      if (!field || field.closest(".style-fields").hidden) {
        return;
      }

      const maximumHeight = Math.max(180, Math.floor(globalScope.innerHeight * 0.44));
      field.style.height = "auto";
      const contentHeight = field.scrollHeight + 2;
      field.style.height = `${Math.max(76, Math.min(contentHeight, maximumHeight))}px`;
      field.style.overflowY = contentHeight > maximumHeight ? "auto" : "hidden";
    }

    updateMatchCount() {
      const selector = this.shadow.querySelector('[name="selector"]').value.trim();
      const result = globalScope.ElementForgeSelector.countMatches(selector);
      const meta = this.shadow.querySelector(".selector-meta");
      meta.textContent = result.error
        ? `Invalid selector: ${result.error}`
        : `${result.count} matching element${result.count === 1 ? "" : "s"} on this page`;
      meta.style.color = result.error || result.count === 0 ? "#b42318" : "#806b70";
    }

    buildPayload(action) {
      if (action === ACTIONS.RESTYLE) {
        return { css: this.shadow.querySelector('[name="css"]').value.trim() };
      }

      if (action === ACTIONS.MODIFY) {
        return {
          mode: this.shadow.querySelector('[name="modifyMode"]').value,
          attributeName: this.shadow.querySelector('[name="attributeName"]').value.trim(),
          value: this.shadow.querySelector('[name="value"]').value,
        };
      }

      return {};
    }

    async saveRule() {
      const selector = this.shadow.querySelector('[name="selector"]').value.trim();
      const action = this.shadow.querySelector('[name="action"]').value;
      const payload = this.buildPayload(action);
      const matchResult = globalScope.ElementForgeSelector.countMatches(selector);

      if (matchResult.error) {
        this.setStatus("Fix the CSS selector before saving.");
        return;
      }
      if (matchResult.count === 0) {
        this.setStatus("The selector must match at least one element.");
        return;
      }
      if (action === ACTIONS.RESTYLE && !payload.css) {
        this.setStatus("Enter at least one CSS declaration.");
        return;
      }
      if (
        action === ACTIONS.MODIFY &&
        payload.mode === MODIFY_MODES.ATTRIBUTE &&
        !ATTRIBUTE_NAME_PATTERN.test(payload.attributeName)
      ) {
        this.setStatus("Enter a valid attribute name.");
        return;
      }

      const saveButton = this.shadow.querySelector(".save");
      saveButton.disabled = true;
      this.setStatus("Saving…", true);

      try {
        await this.onSave({
          domain: this.domain,
          selector,
          scope: this.selectedScope,
          action,
          payload,
          enabled: true,
        });
        this.setStatus("Rule saved and applied.", true);
        globalScope.setTimeout(() => this.stop(), 550);
      } catch (error) {
        saveButton.disabled = false;
        this.setStatus(error.message || "Could not save this rule.");
      }
    }

    setStatus(message, success = false) {
      const status = this.shadow.querySelector(".status");
      status.textContent = message;
      status.classList.toggle("success", success);
    }

    stop() {
      if (this.phase === "idle") {
        return;
      }

      document.removeEventListener("mousemove", this.boundMove, true);
      document.removeEventListener("click", this.boundClick, true);
      document.removeEventListener("keydown", this.boundKeydown, true);
      globalScope.removeEventListener("scroll", this.boundViewportChange, true);
      globalScope.removeEventListener("resize", this.boundViewportChange, true);
      for (const customSelect of this.customSelects) {
        customSelect.destroy();
      }
      this.clearMatchHighlights();
      this.host.remove();
      this.phase = "idle";
      this.host = null;
      this.shadow = null;
      this.overlay = null;
      this.overlayLabel = null;
      this.matchOverlays = [];
      this.panel = null;
      this.customSelects = [];
      this.selectedElement = null;
      this.modifyDrafts = null;
      this.hoveredElement = null;
    }
  }

  globalScope.ElementForgeVisualPicker = VisualPicker;
})(globalThis);
