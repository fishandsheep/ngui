import { describe, expect, it } from "vitest";
import { engineEn } from "./en/engine";
import { uiEn } from "./en/ui";
import { engineZh } from "./zh/engine";
import { uiZh } from "./zh/ui";

/**
 * `MessageKey` is derived from the English catalogs, but the zh catalogs are
 * `Partial`/fallback-based, so nothing at compile time forces full coverage.
 * This test is the contract: every English key must have a non-empty zh
 * entry, and zh must not invent keys the English catalogs do not define.
 */

const asRecord = (catalog: object): Record<string, unknown> => catalog as Record<string, unknown>;

const uiKeys = Object.keys(uiEn);
const engineKeys = Object.keys(engineEn);

/** Missing means: absent, not a string/function, or a string that is blank. */
const isMissing = (value: unknown): boolean => {
  if (typeof value === "function") return false;
  return typeof value !== "string" || value.trim().length === 0;
};

const missingKeys = (catalog: object, keys: string[]): string[] => {
  const record = asRecord(catalog);
  return keys.filter((key) => isMissing(record[key]));
};

describe("zh catalog parity", () => {
  it("translates every UI message", () => {
    const missing = missingKeys(uiZh, uiKeys);
    expect(missing, `uiZh is missing or empty for: ${missing.join(", ")}`).toEqual([]);
  });

  it("translates every engine message", () => {
    const missing = missingKeys(engineZh, engineKeys);
    expect(missing, `engineZh is missing or empty for: ${missing.join(", ")}`).toEqual([]);
  });

  it("defines no zh keys that are absent from the English catalogs", () => {
    const enKeys = new Set([...uiKeys, ...engineKeys]);
    const unknown = [...Object.keys(asRecord(uiZh)), ...Object.keys(asRecord(engineZh))].filter(
      (key) => !enKeys.has(key)
    );
    expect(unknown, `zh catalogs define unknown keys: ${unknown.join(", ")}`).toEqual([]);
  });

  it("does not leave long English sentences untranslated in zh catalogs", () => {
    const zhAll = { ...asRecord(uiZh), ...asRecord(engineZh) };
    const enAll = { ...asRecord(uiEn), ...asRecord(engineEn) };
    const untranslated = Object.keys(enAll).filter((key) => {
      const enVal = enAll[key];
      const zhVal = zhAll[key];
      if (typeof enVal !== "string" || typeof zhVal !== "string") return false;
      // Short brand/format labels and pure placeholder templates (e.g. `{request} → {where}`) are intentionally shared.
      const staticText = enVal.replace(/\{[^}]+\}/g, "").replace(/[^\p{L}]/gu, "");
      return staticText.length > 15 && enVal === zhVal;
    });
    expect(untranslated, `Untranslated zh strings: ${untranslated.join(", ")}`).toEqual([]);
  });
});
