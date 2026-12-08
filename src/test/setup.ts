import "@testing-library/jest-dom/vitest";

Object.defineProperty(window.navigator, "language", { configurable: true, value: "zh-CN" });

/**
 * jsdom implements `<dialog>` without `showModal`, so any component that opens
 * a modal would crash the workspace under test. The polyfill only toggles the
 * `open` attribute — exactly what the tests need to observe.
 */
if (typeof HTMLDialogElement !== "undefined" && typeof HTMLDialogElement.prototype.showModal !== "function") {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}

/**
 * Node 25+ exposes a global `localStorage` that is `undefined` unless
 * `--localstorage-file` is passed, and it shadows the jsdom implementation
 * that Vitest installs. Make the storage API deterministic on every Node
 * version so the suite behaves the same locally (Node 26) and in CI.
 */
function installLocalStorageShim(): void {
  const entries = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return entries.size;
    },
    key(index: number) {
      return [...entries.keys()][index] ?? null;
    },
    getItem(key: string) {
      return entries.get(String(key)) ?? null;
    },
    setItem(key: string, value: string) {
      entries.set(String(key), String(value));
    },
    removeItem(key: string) {
      entries.delete(String(key));
    },
    clear() {
      entries.clear();
    }
  };

  Object.defineProperty(window, "localStorage", { configurable: true, writable: true, value: storage });
  Object.defineProperty(window, "sessionStorage", { configurable: true, writable: true, value: storage });
}

installLocalStorageShim();
