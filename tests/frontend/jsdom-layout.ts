// Layout dimensions and pointer geometry are verified in Electron. jsdom has no layout engine.
if (!window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
