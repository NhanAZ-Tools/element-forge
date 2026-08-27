(function initializeRulePreview(globalScope) {
  "use strict";

  class RulePreview {
    constructor(ownerDocument = globalScope.document) {
      this.document = ownerDocument;
      this.host = null;
      this.shadow = null;
      this.elements = [];
      this.overlays = [];
      this.animationFrame = null;
      this.boundUpdate = this.scheduleUpdate.bind(this);
    }

    show(elements, label) {
      this.stop();
      this.elements = Array.from(elements || [])
        .filter((element) => element instanceof globalScope.Element && element.isConnected)
        .slice(0, 500);
      if (!this.elements.length) {
        return 0;
      }

      this.host = this.document.createElement("div");
      this.host.dataset.elementForgeRoot = "rule-preview";
      this.host.style.setProperty("all", "initial", "important");
      this.host.style.setProperty("position", "fixed", "important");
      this.host.style.setProperty("inset", "0", "important");
      this.host.style.setProperty("width", "0", "important");
      this.host.style.setProperty("height", "0", "important");
      this.host.style.setProperty("z-index", "2147483646", "important");
      this.host.style.setProperty("pointer-events", "none", "important");
      this.shadow = this.host.attachShadow({ mode: "open" });
      this.shadow.innerHTML = `
        <style>
          :host { all: initial; }
          * { box-sizing: border-box; font-family: "Element Forge Space Grotesk", sans-serif; }
          .preview-outline {
            position: fixed;
            z-index: 2147483645;
            display: none;
            border: 2px solid #e85d6a;
            border-radius: 7px;
            background: rgba(232, 93, 106, .12);
            box-shadow: 0 0 0 1px rgba(255, 255, 255, .92) inset, 0 5px 16px rgba(179, 49, 63, .2);
          }
          .preview-banner {
            position: fixed;
            left: 50%;
            top: 14px;
            z-index: 2147483646;
            display: flex;
            min-height: 40px;
            align-items: center;
            padding: 9px 15px;
            color: #fff;
            background: #d84a58;
            border: 1px solid rgba(255, 255, 255, .34);
            border-radius: 999px;
            box-shadow: 0 8px 24px rgba(179, 49, 63, .32);
            font: 650 13px/1.25 "Element Forge Space Grotesk", sans-serif;
            white-space: nowrap;
            transform: translateX(-50%);
          }
        </style>
        <div class="preview-banner"></div>
        <div class="preview-outlines"></div>
      `;
      this.shadow.querySelector(".preview-banner").textContent = label;
      const outlines = this.shadow.querySelector(".preview-outlines");
      for (const _element of this.elements) {
        const overlay = this.document.createElement("div");
        overlay.className = "preview-outline";
        outlines.append(overlay);
        this.overlays.push(overlay);
      }
      this.document.documentElement.append(this.host);
      globalScope.addEventListener("scroll", this.boundUpdate, true);
      globalScope.addEventListener("resize", this.boundUpdate, true);
      this.update();
      this.elements[0].scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      this.scheduleUpdate();
      return this.elements.length;
    }

    scheduleUpdate() {
      if (this.animationFrame !== null) {
        return;
      }
      this.animationFrame = globalScope.requestAnimationFrame(() => {
        this.animationFrame = null;
        this.update();
      });
    }

    update() {
      this.elements.forEach((element, index) => {
        const overlay = this.overlays[index];
        if (!overlay || !element.isConnected) {
          if (overlay) {
            overlay.style.display = "none";
          }
          return;
        }
        const rectangle = element.getBoundingClientRect();
        if (rectangle.width <= 0 || rectangle.height <= 0) {
          overlay.style.display = "none";
          return;
        }
        overlay.style.display = "block";
        overlay.style.left = `${rectangle.left}px`;
        overlay.style.top = `${rectangle.top}px`;
        overlay.style.width = `${rectangle.width}px`;
        overlay.style.height = `${rectangle.height}px`;
      });
    }

    stop() {
      if (this.animationFrame !== null) {
        globalScope.cancelAnimationFrame(this.animationFrame);
        this.animationFrame = null;
      }
      globalScope.removeEventListener("scroll", this.boundUpdate, true);
      globalScope.removeEventListener("resize", this.boundUpdate, true);
      this.host?.remove();
      this.host = null;
      this.shadow = null;
      this.elements = [];
      this.overlays = [];
    }
  }

  globalScope.ElementForgeRulePreview = RulePreview;
})(globalThis);
