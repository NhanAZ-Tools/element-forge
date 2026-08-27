(function initializePicker(globalScope) {
  "use strict";

  const { ACTIONS, MODIFY_MODES } = globalScope.ElementForgeConstants;
  const ATTRIBUTE_NAME_PATTERN = /^[^\s"'<>\/=]+$/;

  class VisualPicker {
    constructor({ domain, onSave }) {
      this.domain = domain;
      this.onSave = onSave;
      this.host = null;
      this.shadow = null;
      this.overlay = null;
      this.overlayLabel = null;
      this.panel = null;
      this.selectedElement = null;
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
      const fontBaseUrl = chrome.runtime.getURL("src/assets/fonts/");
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
          @font-face { font-family: "Space Grotesk"; src: url("${fontBaseUrl}SpaceGrotesk-Light.ttf") format("truetype"); font-weight: 300; font-style: normal; font-display: swap; }
          @font-face { font-family: "Space Grotesk"; src: url("${fontBaseUrl}SpaceGrotesk-Regular.ttf") format("truetype"); font-weight: 400; font-style: normal; font-display: swap; }
          @font-face { font-family: "Space Grotesk"; src: url("${fontBaseUrl}SpaceGrotesk-Medium.ttf") format("truetype"); font-weight: 500; font-style: normal; font-display: swap; }
          @font-face { font-family: "Space Grotesk"; src: url("${fontBaseUrl}SpaceGrotesk-SemiBold.ttf") format("truetype"); font-weight: 600; font-style: normal; font-display: swap; }
          @font-face { font-family: "Space Grotesk"; src: url("${fontBaseUrl}SpaceGrotesk-Bold.ttf") format("truetype"); font-weight: 700 900; font-style: normal; font-display: swap; }
          :host { all: initial; color-scheme: light; }
          * { box-sizing: border-box; font-family: "Space Grotesk", sans-serif; }
          .highlight {
            position: fixed;
            z-index: 2147483646;
            display: none;
            pointer-events: none;
            border: 2px solid #e85d6a;
            background: rgba(232, 93, 106, .14);
            border-radius: 3px;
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
            font: 600 11px/1.25 "Space Grotesk", sans-serif;
            text-overflow: ellipsis;
            white-space: nowrap;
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
            border-radius: 14px;
            box-shadow: 0 22px 60px rgba(92, 42, 50, .24);
            font: 400 13px/1.45 "Space Grotesk", sans-serif;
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
            border-radius: 8px;
            outline: none;
            font: inherit;
          }
          textarea { min-height: 76px; resize: vertical; font-family: "Space Grotesk", sans-serif; }
          input:focus, select:focus, textarea:focus { border-color: #e85d6a; box-shadow: 0 0 0 3px rgba(232, 93, 106, .12); }
          .selector-meta { min-height: 18px; margin-top: 4px; color: #806b70; font-size: 11px; }
          .hint { margin: 5px 0 0; color: #806b70; font-size: 11px; }
          .fields[hidden] { display: none; }
          .actions { display: flex; gap: 8px; margin-top: 16px; }
          button {
            min-height: 36px;
            padding: 8px 12px;
            border: 0;
            border-radius: 8px;
            cursor: pointer;
            font: 650 12px/1 "Space Grotesk", sans-serif;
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
            padding: 8px 12px;
            color: #fff;
            background: rgba(27, 22, 36, .93);
            border-radius: 999px;
            box-shadow: 0 6px 18px rgba(0, 0, 0, .18);
            font: 600 12px/1.2 "Space Grotesk", sans-serif;
            pointer-events: none;
            transform: translateX(-50%);
          }
          .picker-tip.visible { display: block; }
        </style>
        <div class="highlight"><div class="highlight-label"></div></div>
        <div class="picker-tip">Click an element to forge a rule · Esc to cancel</div>
        <section class="panel" role="dialog" aria-label="Create element rule">
          <div class="brand"><img class="mark" src="${logoUrl}" alt=""><h1>Forge a rule</h1></div>
          <p class="domain"></p>
          <label for="ef-selector">CSS selector</label>
          <input id="ef-selector" name="selector" spellcheck="false" autocomplete="off">
          <div class="selector-meta" aria-live="polite"></div>
          <label for="ef-action">Action</label>
          <select id="ef-action" name="action">
            <option value="hide">Hide visually</option>
            <option value="remove">Remove from the page</option>
            <option value="restyle">Restyle with CSS</option>
            <option value="modify">Modify content or attribute</option>
          </select>
          <div class="fields style-fields" hidden>
            <label for="ef-css">CSS declarations</label>
            <textarea id="ef-css" name="css" placeholder="color: #e85d6a;\nfont-weight: 700;"></textarea>
            <p class="hint">Enter declarations only; the selected element is targeted automatically.</p>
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
            <label for="ef-value">Replacement value</label>
            <textarea id="ef-value" name="value" placeholder="New value"></textarea>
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
      this.shadow.querySelector('[name="modifyMode"]').addEventListener("change", () => this.updateFields());
      this.shadow.querySelector('[name="selector"]').addEventListener("input", () => this.updateMatchCount());
    }

    beginPicking() {
      this.phase = "picking";
      this.selectedElement = null;
      this.hoveredElement = null;
      this.panel.classList.remove("visible");
      this.shadow.querySelector(".picker-tip").classList.add("visible");
      this.overlay.style.display = "none";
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
        this.stop();
      }
    }

    handleViewportChange() {
      const element = this.phase === "editor" ? this.selectedElement : this.hoveredElement;
      if (element && element.isConnected) {
        this.highlight(element);
      }
    }

    isUiEvent(event) {
      return event.composedPath().includes(this.host);
    }

    highlight(element) {
      const rectangle = element.getBoundingClientRect();
      this.overlay.style.display = "block";
      this.overlay.style.left = `${Math.max(0, rectangle.left)}px`;
      this.overlay.style.top = `${Math.max(0, rectangle.top)}px`;
      this.overlay.style.width = `${Math.max(0, rectangle.width)}px`;
      this.overlay.style.height = `${Math.max(0, rectangle.height)}px`;
      this.overlayLabel.textContent = this.describeElement(element);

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
      let selector;
      try {
        selector = globalScope.ElementForgeSelector.generateSelector(this.selectedElement);
      } catch (_error) {
        selector = this.selectedElement.localName;
      }

      this.shadow.querySelector('[name="selector"]').value = selector;
      this.shadow.querySelector('[name="action"]').value = ACTIONS.HIDE;
      this.shadow.querySelector('[name="css"]').value = "";
      this.shadow.querySelector('[name="modifyMode"]').value = MODIFY_MODES.TEXT;
      this.shadow.querySelector('[name="attributeName"]').value = "";
      this.shadow.querySelector('[name="value"]').value = "";
      this.panel.classList.add("visible");
      this.updateFields();
      this.updateMatchCount();
      this.highlight(this.selectedElement);
    }

    updateFields() {
      const action = this.shadow.querySelector('[name="action"]').value;
      const modifyMode = this.shadow.querySelector('[name="modifyMode"]').value;
      this.shadow.querySelector(".style-fields").hidden = action !== ACTIONS.RESTYLE;
      this.shadow.querySelector(".modify-fields").hidden = action !== ACTIONS.MODIFY;
      this.shadow.querySelector(".attribute-field").hidden =
        action !== ACTIONS.MODIFY || modifyMode !== MODIFY_MODES.ATTRIBUTE;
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
      this.host.remove();
      this.phase = "idle";
      this.host = null;
      this.shadow = null;
      this.overlay = null;
      this.overlayLabel = null;
      this.panel = null;
      this.selectedElement = null;
      this.hoveredElement = null;
    }
  }

  globalScope.ElementForgeVisualPicker = VisualPicker;
})(globalThis);
