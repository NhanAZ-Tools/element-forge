(function initializeRuleEngine(globalScope) {
  "use strict";

  const { ACTIONS, MODIFY_MODES } = globalScope.ElementForgeConstants;
  const ATTRIBUTE_NAME_PATTERN = /^[^\s"'<>\/=]+$/;

  class RuleEngine {
    constructor(ownerDocument = globalScope.document) {
      this.document = ownerDocument;
      this.rules = [];
      this.styleElements = [];
      this.undoStack = [];
      this.modifiedElements = new Map();
      this.removedElements = new Map();
      this.observer = null;
      this.animationFrame = null;
      this.errors = [];
    }

    setRules(rules) {
      this.reset();
      this.rules = Array.isArray(rules) ? rules.filter((rule) => rule.enabled) : [];

      for (const rule of this.rules) {
        if (!this.isValidSelector(rule.selector)) {
          this.errors.push({ ruleId: rule.id, message: "Invalid CSS selector" });
          continue;
        }

        if (rule.action === ACTIONS.HIDE || rule.action === ACTIONS.RESTYLE) {
          this.installStyleRule(rule);
        }
      }

      this.applyDynamicRules();
      this.observePage();
    }

    reset() {
      if (this.observer) {
        this.observer.disconnect();
        this.observer = null;
      }

      if (this.animationFrame !== null) {
        globalScope.cancelAnimationFrame(this.animationFrame);
        this.animationFrame = null;
      }

      for (const styleElement of this.styleElements) {
        styleElement.remove();
      }
      this.styleElements = [];

      for (let index = this.undoStack.length - 1; index >= 0; index -= 1) {
        try {
          this.undoStack[index]();
        } catch (_error) {
          // A page may have independently replaced the node. In that case there is
          // nothing safe for the extension to restore.
        }
      }

      this.undoStack = [];
      this.modifiedElements.clear();
      this.removedElements.clear();
      this.errors = [];
    }

    destroy() {
      this.reset();
      this.rules = [];
    }

    isValidSelector(selector) {
      try {
        this.document.querySelector(selector);
        return true;
      } catch (_error) {
        return false;
      }
    }

    installStyleRule(rule) {
      const declarations =
        rule.action === ACTIONS.HIDE
          ? "display: none !important;"
          : String(rule.payload.css || "");

      if (!declarations.trim()) {
        return;
      }

      const styleElement = this.document.createElement("style");
      styleElement.dataset.elementForgeStyle = rule.id;
      styleElement.textContent = `${rule.selector} { ${declarations} }`;
      (this.document.head || this.document.documentElement).append(styleElement);
      this.styleElements.push(styleElement);
    }

    observePage() {
      const hasDynamicRules = this.rules.some(
        (rule) => rule.action === ACTIONS.REMOVE || rule.action === ACTIONS.MODIFY,
      );

      if (!hasDynamicRules || !this.document.documentElement) {
        return;
      }

      this.observer = new MutationObserver(() => this.scheduleDynamicRules());
      this.observer.observe(this.document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      });
    }

    scheduleDynamicRules() {
      if (this.animationFrame !== null) {
        return;
      }

      this.animationFrame = globalScope.requestAnimationFrame(() => {
        this.animationFrame = null;
        this.applyDynamicRules();
      });
    }

    applyDynamicRules() {
      // Disconnect while applying so our own DOM changes do not recursively
      // schedule another pass. A full scan still catches every external change.
      const observer = this.observer;
      if (observer) {
        observer.disconnect();
      }

      try {
        for (const rule of this.rules) {
          if (rule.action !== ACTIONS.REMOVE && rule.action !== ACTIONS.MODIFY) {
            continue;
          }

          let elements;
          try {
            elements = Array.from(this.document.querySelectorAll(rule.selector));
          } catch (_error) {
            continue;
          }

          for (const element of elements) {
            if (this.isExtensionElement(element)) {
              continue;
            }

            if (rule.action === ACTIONS.REMOVE) {
              this.removeElement(rule, element);
            } else {
              this.modifyElement(rule, element);
            }
          }
        }
      } finally {
        if (observer && this.document.documentElement) {
          observer.observe(this.document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            characterData: true,
          });
        }
      }
    }

    isExtensionElement(element) {
      return Boolean(
        element.matches("[data-element-forge-root]") ||
          element.closest("[data-element-forge-root]"),
      );
    }

    removeElement(rule, element) {
      let processed = this.removedElements.get(rule.id);
      if (!processed) {
        processed = new WeakSet();
        this.removedElements.set(rule.id, processed);
      }

      if (processed.has(element) || !element.parentNode) {
        return;
      }

      processed.add(element);
      const placeholder = this.document.createComment(`element-forge:${rule.id}`);
      element.replaceWith(placeholder);
      this.undoStack.push(() => {
        if (placeholder.parentNode) {
          placeholder.replaceWith(element);
        }
      });
    }

    modifyElement(rule, element) {
      let originals = this.modifiedElements.get(rule.id);
      if (!originals) {
        originals = new WeakMap();
        this.modifiedElements.set(rule.id, originals);
      }

      const mode = rule.payload.mode || MODIFY_MODES.TEXT;
      const replacement = String(rule.payload.value ?? "");

      if (!originals.has(element)) {
        const original = this.captureOriginalValue(element, mode, rule.payload.attributeName);
        if (!original) {
          return;
        }
        originals.set(element, original);
        this.undoStack.push(() => this.restoreOriginalValue(element, original));
      }

      if (mode === MODIFY_MODES.TEXT && element.textContent !== replacement) {
        element.textContent = replacement;
      } else if (mode === MODIFY_MODES.HTML && element.innerHTML !== replacement) {
        element.innerHTML = replacement;
      } else if (mode === MODIFY_MODES.ATTRIBUTE) {
        const attributeName = String(rule.payload.attributeName || "").trim();
        if (ATTRIBUTE_NAME_PATTERN.test(attributeName)) {
          if (element.getAttribute(attributeName) !== replacement) {
            element.setAttribute(attributeName, replacement);
          }
        }
      }
    }

    captureOriginalValue(element, mode, attributeName) {
      if (mode === MODIFY_MODES.TEXT || mode === MODIFY_MODES.HTML) {
        return { mode, childNodes: Array.from(element.childNodes) };
      }

      if (mode === MODIFY_MODES.ATTRIBUTE) {
        const name = String(attributeName || "").trim();
        if (!ATTRIBUTE_NAME_PATTERN.test(name)) {
          return null;
        }
        return {
          mode,
          name,
          hadAttribute: element.hasAttribute(name),
          value: element.getAttribute(name),
        };
      }

      return null;
    }

    restoreOriginalValue(element, original) {
      if (original.mode === MODIFY_MODES.TEXT || original.mode === MODIFY_MODES.HTML) {
        element.replaceChildren(...original.childNodes);
      } else if (original.mode === MODIFY_MODES.ATTRIBUTE) {
        if (original.hadAttribute) {
          element.setAttribute(original.name, original.value);
        } else {
          element.removeAttribute(original.name);
        }
      }
    }

    getStatus() {
      return {
        activeRuleCount: this.rules.length,
        errors: [...this.errors],
      };
    }
  }

  globalScope.ElementForgeRuleEngine = RuleEngine;
})(globalThis);
