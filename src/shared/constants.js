(function initializeConstants(globalScope) {
  "use strict";

  const ACTIONS = Object.freeze({
    HIDE: "hide",
    REMOVE: "remove",
    RESTYLE: "restyle",
    MODIFY: "modify",
  });

  const MODIFY_MODES = Object.freeze({
    TEXT: "text",
    HTML: "html",
    ATTRIBUTE: "attribute",
  });

  globalScope.ElementForgeConstants = Object.freeze({
    ACTIONS,
    MODIFY_MODES,
    MESSAGE_TYPES: Object.freeze({
      START_PICKER: "element-forge:start-picker",
      PREVIEW_RULE: "element-forge:preview-rule",
      RULES_CHANGED: "element-forge:rules-changed",
      GET_STATUS: "element-forge:get-status",
    }),
  });
})(globalThis);
