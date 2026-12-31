import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import react from "eslint-plugin-react";
import reactHooks from "./scripts/react-compiler-lint.mjs";
import jsxA11y from "eslint-plugin-jsx-a11y";
import globals from "globals";

const eslintConfig = defineConfig([
  // What eslint-config-next's core-web-vitals and typescript configs set,
  // without Next's own rules.
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{js,jsx,mjs,ts,tsx,mts,cts}"],
    plugins: { react, "react-hooks": reactHooks, "jsx-a11y": jsxA11y },
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    settings: { react: { version: "detect" } },
    rules: {
      ...react.configs.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      "react/no-unknown-property": "off",
      "react/react-in-jsx-scope": "off",
      "react/prop-types": "off",
      "react/jsx-no-target-blank": "off",
      "jsx-a11y/alt-text": ["warn", { elements: ["img"], img: ["Image"] }],
      "jsx-a11y/aria-props": "warn",
      "jsx-a11y/aria-proptypes": "warn",
      "jsx-a11y/aria-unsupported-elements": "warn",
      "jsx-a11y/role-has-required-aria-props": "warn",
      "jsx-a11y/role-supports-aria-props": "warn",
    },
  },
  {
    // These two still name Next's `no-img-element` rule in comments, which
    // would otherwise fail as an unknown rule. The rule stands in here,
    // doing nothing, until the sweep after industrial-redesign
    // (docs/vite-migration.md) drops the comments, and this.
    files: ["app/components/image-gallery.tsx", "app/lib/server/share-image.tsx"],
    plugins: { "@next/next": { rules: { "no-img-element": { create: () => ({}) } } } },
    linterOptions: { reportUnusedDisableDirectives: "off" },
  },
  globalIgnores([
    "test-results/**",
    "playwright-report/**",
    // Builds, and the dev server's state.
    "dist/**",
    "dist-test/**",
    ".dev/**",
  ]),
]);

export default eslintConfig;
