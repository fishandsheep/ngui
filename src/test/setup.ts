import "@testing-library/jest-dom/vitest";

Object.defineProperty(window.navigator, "language", { configurable: true, value: "zh-CN" });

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
