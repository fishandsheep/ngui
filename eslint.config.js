import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import jsxA11y from "eslint-plugin-jsx-a11y";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

// The jsx-a11y preset reports everything as an error. Accessibility findings are warnings here, and
// rules the preset deliberately leaves off (such as control-has-associated-label) must stay off.
const asWarning = (setting) => {
  const [severity, ...options] = Array.isArray(setting) ? setting : [setting];
  return severity === "error" ? ["warn", ...options] : setting;
};

const jsxA11yRules = Object.fromEntries(
  Object.entries(jsxA11y.flatConfigs.recommended.rules).map(([ruleId, setting]) => [ruleId, asWarning(setting)])
);

export default defineConfig(
  globalIgnores(["dist/", "test-results/", "vite.config.js", "vite.config.d.ts", "*.tsbuildinfo"]),

  // JavaScript: this file.
  {
    files: ["**/*.{js,mjs,cjs}"],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node }
  },

  // TypeScript: the app, unit tests, Playwright specs and the build config. Not type-checked on purpose.
  {
    files: ["**/*.{ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.recommended]
  },

  // The app and its unit tests run in the browser (jsdom under Vitest).
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser }
  },

  // Playwright specs and the Vite/Playwright config files run in Node.
  {
    files: ["tests/**/*.ts", "*.config.ts"],
    languageOptions: { globals: globals.node }
  },

  // Hook rules. eslint-plugin-react-hooks 7 folds its React Compiler checks into `recommended`;
  // the project opts into the two hook rules only.
  {
    files: ["**/*.{ts,tsx}"],
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh
    },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // Options taken from the plugin's own `vite` preset.
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true, allowCompoundComponents: true }]
    }
  },

  // Accessibility, JSX only.
  {
    files: ["**/*.tsx"],
    plugins: { "jsx-a11y": jsxA11y },
    rules: jsxA11yRules
  }
);
