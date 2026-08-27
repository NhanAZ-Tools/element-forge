(function initializeSelectorTools(globalScope) {
  "use strict";

  function cssEscape(value) {
    if (globalScope.CSS && typeof globalScope.CSS.escape === "function") {
      return globalScope.CSS.escape(value);
    }

    return String(value).replace(/[^a-zA-Z0-9_-]/g, (character) => {
      return `\\${character.codePointAt(0).toString(16)} `;
    });
  }

  function escapeAttributeValue(value) {
    return String(value)
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/[\n\r\f]/g, " ");
  }

  function isUnique(selector, ownerDocument) {
    try {
      return ownerDocument.querySelectorAll(selector).length === 1;
    } catch (_error) {
      return false;
    }
  }

  function buildSegment(element) {
    const tagName = element.localName || element.tagName.toLowerCase();
    let segment = tagName;

    const classNames = Array.from(element.classList || [])
      .filter((name) => name && name.length < 64)
      .slice(0, 3);

    if (classNames.length) {
      segment += classNames.map((name) => `.${cssEscape(name)}`).join("");
    }

    const parent = element.parentElement;
    if (parent) {
      const sameTagSiblings = Array.from(parent.children).filter(
        (sibling) => sibling.localName === element.localName,
      );
      if (sameTagSiblings.length > 1) {
        segment += `:nth-of-type(${sameTagSiblings.indexOf(element) + 1})`;
      }
    }

    return segment;
  }

  function generateSelector(element) {
    if (!(element instanceof globalScope.Element)) {
      throw new TypeError("A page element is required.");
    }

    const ownerDocument = element.ownerDocument;
    if (element.id) {
      const idSelector = `#${cssEscape(element.id)}`;
      if (isUnique(idSelector, ownerDocument)) {
        return idSelector;
      }
    }

    const tagName = element.localName;
    const stableAttributes = ["data-testid", "data-test", "data-qa", "name", "aria-label"];
    for (const attributeName of stableAttributes) {
      const value = element.getAttribute(attributeName);
      if (!value || value.length > 120) {
        continue;
      }

      const attributeSelector = `${tagName}[${attributeName}="${escapeAttributeValue(value)}"]`;
      if (isUnique(attributeSelector, ownerDocument)) {
        return attributeSelector;
      }
    }

    const segments = [];
    let current = element;
    while (current && current.nodeType === Node.ELEMENT_NODE) {
      if (current.id) {
        const idSelector = `#${cssEscape(current.id)}`;
        if (isUnique(idSelector, ownerDocument)) {
          segments.unshift(idSelector);
          return segments.join(" > ");
        }
      }

      segments.unshift(buildSegment(current));
      const selector = segments.join(" > ");
      if (isUnique(selector, ownerDocument)) {
        return selector;
      }

      if (current === ownerDocument.body || current === ownerDocument.documentElement) {
        break;
      }
      current = current.parentElement;
    }

    return segments.join(" > ");
  }

  function countMatches(selector, ownerDocument = globalScope.document) {
    try {
      return { count: ownerDocument.querySelectorAll(selector).length, error: null };
    } catch (error) {
      return { count: 0, error: error.message };
    }
  }

  globalScope.ElementForgeSelector = Object.freeze({
    generateSelector,
    countMatches,
  });
})(globalThis);
