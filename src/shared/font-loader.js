(function initializeFontLoader(globalScope) {
  "use strict";

  const FAMILY = "Element Forge Space Grotesk";
  const FONT_FILES = [
    ["SpaceGrotesk-Light.ttf", "300"],
    ["SpaceGrotesk-Regular.ttf", "400"],
    ["SpaceGrotesk-Medium.ttf", "500"],
    ["SpaceGrotesk-SemiBold.ttf", "600"],
    ["SpaceGrotesk-Bold.ttf", "700"],
  ];
  let loadPromise = null;

  function ensureLoaded() {
    if (!globalScope.FontFace || !globalScope.document?.fonts) {
      return Promise.resolve(false);
    }
    if (loadPromise) {
      return loadPromise;
    }

    loadPromise = Promise.all(
      FONT_FILES.map(async ([fileName, weight]) => {
        const source = `url("${chrome.runtime.getURL(`src/assets/fonts/${fileName}`)}")`;
        const face = new globalScope.FontFace(FAMILY, source, {
          style: "normal",
          weight,
        });
        const loadedFace = await face.load();
        globalScope.document.fonts.add(loadedFace);
        return loadedFace;
      }),
    ).then(() => true);

    return loadPromise;
  }

  globalScope.ElementForgeFontLoader = Object.freeze({ FAMILY, ensureLoaded });
})(globalThis);
