(function initializeModal(globalScope) {
  "use strict";

  let activeRequest = null;

  function createModal() {
    const layer = document.createElement("div");
    layer.className = "modal-layer";
    layer.hidden = true;
    layer.innerHTML = `
      <section class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="modal-title" aria-describedby="modal-message">
        <div class="modal-heading">
          <span class="modal-symbol" aria-hidden="true">
            <img src="${chrome.runtime.getURL("src/assets/icons/trash-xmark.svg")}" alt="">
          </span>
          <div>
            <h2 id="modal-title"></h2>
            <p id="modal-message"></p>
          </div>
        </div>
        <div class="modal-actions">
          <button class="ghost modal-cancel" type="button">Cancel</button>
          <button class="danger modal-confirm" type="button">Confirm</button>
        </div>
      </section>
    `;
    document.body.append(layer);
    return layer;
  }

  function getModal() {
    return document.querySelector(".modal-layer") || createModal();
  }

  function close(result) {
    if (!activeRequest) {
      return;
    }

    const { layer, resolve, previouslyFocused } = activeRequest;
    activeRequest = null;
    layer.hidden = true;
    document.removeEventListener("keydown", handleKeydown, true);
    previouslyFocused?.focus?.({ preventScroll: true });
    resolve(result);
  }

  function handleKeydown(event) {
    if (!activeRequest) {
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close(false);
      return;
    }
    if (event.key !== "Tab") {
      return;
    }

    const buttons = Array.from(activeRequest.layer.querySelectorAll("button:not(:disabled)"));
    if (!buttons.length) {
      return;
    }
    const currentIndex = buttons.indexOf(document.activeElement);
    const nextIndex = event.shiftKey
      ? (currentIndex - 1 + buttons.length) % buttons.length
      : (currentIndex + 1) % buttons.length;
    event.preventDefault();
    buttons[nextIndex].focus({ preventScroll: true });
  }

  function confirm({
    title = "Confirm action",
    message = "Are you sure you want to continue?",
    confirmLabel = "Confirm",
    cancelLabel = "Cancel",
  } = {}) {
    if (activeRequest) {
      close(false);
    }

    const layer = getModal();
    const confirmButton = layer.querySelector(".modal-confirm");
    const cancelButton = layer.querySelector(".modal-cancel");
    layer.querySelector("#modal-title").textContent = title;
    layer.querySelector("#modal-message").textContent = message;
    confirmButton.textContent = confirmLabel;
    cancelButton.textContent = cancelLabel;
    layer.hidden = false;

    return new Promise((resolve) => {
      activeRequest = {
        layer,
        resolve,
        previouslyFocused: document.activeElement,
      };
      const finishConfirm = () => close(true);
      const finishCancel = () => close(false);
      confirmButton.onclick = finishConfirm;
      cancelButton.onclick = finishCancel;
      layer.onclick = (event) => {
        if (event.target === layer) {
          finishCancel();
        }
      };
      document.addEventListener("keydown", handleKeydown, true);
      globalScope.requestAnimationFrame(() => cancelButton.focus({ preventScroll: true }));
    });
  }

  globalScope.ElementForgeModal = Object.freeze({ confirm });
})(globalThis);
