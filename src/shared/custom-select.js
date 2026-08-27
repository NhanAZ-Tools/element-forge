(function initializeCustomSelect(globalScope) {
  "use strict";

  class CustomSelect {
    constructor(selectElement) {
      this.select = selectElement;
      this.root = selectElement.getRootNode();
      this.ownerDocument = selectElement.ownerDocument;
      this.wrapper = this.ownerDocument.createElement("div");
      this.trigger = this.ownerDocument.createElement("button");
      this.valueLabel = this.ownerDocument.createElement("span");
      this.chevron = this.ownerDocument.createElement("img");
      this.menu = this.ownerDocument.createElement("div");
      this.optionButtons = [];
      this.isOpen = false;
      this.originalLabelFor = null;
      this.boundDocumentClick = this.handleDocumentClick.bind(this);
      this.mount();
    }

    mount() {
      this.wrapper.className = "ef-select";
      this.trigger.className = "ef-select-trigger";
      this.trigger.type = "button";
      this.trigger.setAttribute("aria-haspopup", "listbox");
      this.trigger.setAttribute("aria-expanded", "false");
      this.valueLabel.className = "ef-select-value";
      this.chevron.className = "ef-select-chevron";
      this.chevron.src = chrome.runtime.getURL("src/assets/icons/angle-small-down.svg");
      this.chevron.alt = "";
      this.chevron.setAttribute("aria-hidden", "true");
      this.menu.className = "ef-select-menu";
      this.menu.setAttribute("role", "listbox");
      this.menu.hidden = true;

      if (this.select.id) {
        this.trigger.id = `${this.select.id}-trigger`;
        const escapedId = globalScope.CSS.escape(this.select.id);
        const label = this.root.querySelector(`label[for="${escapedId}"]`);
        if (label) {
          this.label = label;
          this.originalLabelFor = label.htmlFor;
          label.htmlFor = this.trigger.id;
        }
      }

      for (const option of Array.from(this.select.options)) {
        const optionButton = this.ownerDocument.createElement("button");
        optionButton.className = "ef-select-option";
        optionButton.type = "button";
        optionButton.setAttribute("role", "option");
        optionButton.dataset.value = option.value;
        optionButton.textContent = option.textContent;
        optionButton.disabled = option.disabled;
        optionButton.addEventListener("click", () => this.selectValue(option.value));
        optionButton.addEventListener("keydown", (event) => this.handleOptionKeydown(event));
        this.optionButtons.push(optionButton);
        this.menu.append(optionButton);
      }

      this.trigger.append(this.valueLabel, this.chevron);
      this.wrapper.append(this.trigger, this.menu);
      this.select.hidden = true;
      this.select.insertAdjacentElement("afterend", this.wrapper);
      this.trigger.addEventListener("click", () => this.toggle());
      this.trigger.addEventListener("keydown", (event) => this.handleTriggerKeydown(event));
      this.ownerDocument.addEventListener("click", this.boundDocumentClick, true);
      this.sync();
      this.select.__elementForgeCustomSelect = this;
    }

    sync() {
      const selectedOption = this.select.options[this.select.selectedIndex];
      this.valueLabel.textContent = selectedOption ? selectedOption.textContent : "";
      this.trigger.disabled = this.select.disabled;
      for (const optionButton of this.optionButtons) {
        const selected = optionButton.dataset.value === this.select.value;
        optionButton.setAttribute("aria-selected", String(selected));
        optionButton.classList.toggle("selected", selected);
      }
    }

    toggle() {
      if (this.isOpen) {
        this.close();
      } else {
        this.open();
      }
    }

    open() {
      if (this.trigger.disabled) {
        return;
      }
      this.isOpen = true;
      this.wrapper.classList.add("open");
      this.trigger.setAttribute("aria-expanded", "true");
      this.menu.hidden = false;
      this.updatePlacement();
      const selected = this.optionButtons.find((button) => button.dataset.value === this.select.value);
      globalScope.requestAnimationFrame(() => {
        (selected || this.optionButtons[0])?.focus({ preventScroll: true });
      });
    }

    updatePlacement() {
      this.wrapper.classList.remove("open-up");
      this.menu.style.maxHeight = "";
      const boundary = this.wrapper.closest(".panel");
      const triggerRect = this.trigger.getBoundingClientRect();
      const menuHeight = this.menu.getBoundingClientRect().height;
      const boundaryRect = boundary?.getBoundingClientRect();
      const boundaryTop = Math.max(8, boundaryRect?.top ?? 8);
      const boundaryBottom = Math.min(
        globalScope.innerHeight - 8,
        boundaryRect?.bottom ?? globalScope.innerHeight - 8,
      );
      const spaceBelow = boundaryBottom - triggerRect.bottom - 6;
      const spaceAbove = triggerRect.top - boundaryTop - 6;
      const opensUp = spaceBelow < menuHeight && spaceAbove > spaceBelow;

      if (opensUp) {
        this.wrapper.classList.add("open-up");
      }
      const availableSpace = opensUp ? spaceAbove : spaceBelow;
      this.menu.style.maxHeight = `${Math.max(40, Math.floor(availableSpace))}px`;
    }

    close({ restoreFocus = false } = {}) {
      if (!this.isOpen) {
        return;
      }
      this.isOpen = false;
      this.wrapper.classList.remove("open", "open-up");
      this.trigger.setAttribute("aria-expanded", "false");
      this.menu.hidden = true;
      if (restoreFocus) {
        this.trigger.focus();
      }
    }

    selectValue(value) {
      const changed = this.select.value !== value;
      this.select.value = value;
      this.sync();
      this.close({ restoreFocus: true });
      if (changed) {
        this.select.dispatchEvent(
          new globalScope.Event("change", { bubbles: true, composed: true }),
        );
      }
    }

    handleDocumentClick(event) {
      if (this.isOpen && !event.composedPath().includes(this.wrapper)) {
        this.close();
      }
    }

    handleTriggerKeydown(event) {
      if (["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) {
        event.preventDefault();
        this.open();
      } else if (event.key === "Escape") {
        this.close();
      }
    }

    handleOptionKeydown(event) {
      const currentIndex = this.optionButtons.indexOf(event.currentTarget);
      let nextIndex = currentIndex;
      if (event.key === "ArrowDown") {
        nextIndex = (currentIndex + 1) % this.optionButtons.length;
      } else if (event.key === "ArrowUp") {
        nextIndex = (currentIndex - 1 + this.optionButtons.length) % this.optionButtons.length;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = this.optionButtons.length - 1;
      } else if (event.key === "Escape" || event.key === "Tab") {
        this.close({ restoreFocus: event.key === "Escape" });
        return;
      } else {
        return;
      }

      event.preventDefault();
      this.optionButtons[nextIndex]?.focus({ preventScroll: true });
    }

    destroy() {
      this.close();
      this.ownerDocument.removeEventListener("click", this.boundDocumentClick, true);
      if (this.label && this.originalLabelFor) {
        this.label.htmlFor = this.originalLabelFor;
      }
      this.wrapper.remove();
      this.select.hidden = false;
      delete this.select.__elementForgeCustomSelect;
    }
  }

  function enhance(root) {
    return Array.from(root.querySelectorAll("select")).map((select) => {
      return select.__elementForgeCustomSelect || new CustomSelect(select);
    });
  }

  function sync(root) {
    for (const select of root.querySelectorAll("select")) {
      select.__elementForgeCustomSelect?.sync();
    }
  }

  function destroy(root) {
    for (const select of root.querySelectorAll("select")) {
      select.__elementForgeCustomSelect?.destroy();
    }
  }

  globalScope.ElementForgeCustomSelect = Object.freeze({ enhance, sync, destroy });
})(globalThis);
