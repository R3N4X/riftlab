import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Los íconos vienen ya optimizados desde el CDN de Riot (Data Dragon).
    rules: { "@next/next/no-img-element": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // App de escritorio compilada por esbuild.
    "desktop/dist/**", "dist-installer/**",
    // Intermediario de Cloudflare: lo compila wrangler.
    "intermediario/**",
    "movil/**",
  ]),
]);

export default eslintConfig;
