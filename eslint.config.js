import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "node_modules/**", "public/app.js", "data/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { rules: { "@typescript-eslint/no-non-null-assertion": "off" } },
  { files: ["e2e/**/*.mjs"], languageOptions: { globals: { process: "readonly", console: "readonly" } } },
);
