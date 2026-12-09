import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";

/**
 * The workspace runs entirely in the browser and never talks to a network.
 * The policy below is the build-time enforcement of that promise: with
 * `connect-src 'none'` and `default-src 'none'`, a supply-chain compromise
 * in any dependency still cannot exfiltrate the configuration text that a
 * user pasted. `style-src 'unsafe-inline'` stays because React Flow and the
 * guided tour position elements through inline style attributes.
 */
const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'none'",
  "media-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join("; ");

/** Injects the CSP as a meta tag into the built index.html. */
function contentSecurityPolicyPlugin(): Plugin {
  return {
    name: "ngui-content-security-policy",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler() {
        return [
          {
            tag: "meta",
            attrs: { "http-equiv": "Content-Security-Policy", content: contentSecurityPolicy },
            injectTo: "head-prepend"
          }
        ];
      }
    }
  };
}

export default defineConfig({
  base: process.env.NGUI_BASE ?? (process.env.GITHUB_ACTIONS ? "/ngui/" : "/"),
  plugins: [react(), contentSecurityPolicyPlugin()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react-vendor", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "reactflow", test: /[\\/]node_modules[\\/](reactflow|@reactflow|d3-)[\\/]/ },
            { name: "icons", test: /[\\/]node_modules[\\/]lucide-react[\\/]/ }
          ]
        }
      }
    }
  },
  test: {
    environment: "jsdom",
    exclude: ["node_modules", "dist", "tests/e2e/**"],
    setupFiles: "./src/test/setup.ts"
  }
});
