/**
 * React Compiler's lint rules (`react-hooks/refs`, `react-hooks/immutability` …)
 * run by the compiler that builds the site (oxc-transform-react, in
 * vite.config.mts), in place of the Babel version eslint-plugin-react-hooks
 * carries: that took 48 of a full lint's 59 seconds, 10 for explorer.tsx
 * alone. The plugin's own rules, `rules-of-hooks` and `exhaustive-deps`,
 * don't use the compiler and stay as they are, and so do all the names,
 * in eslint.config.mjs and in `eslint-disable` comments.
 */
import { createRequire } from "node:module";
import reactHooks from "eslint-plugin-react-hooks";
import { transformSync } from "oxc-transform-react";

const { version } = createRequire(import.meta.url)("oxc-transform-react/package.json");

/** Each rule, by the compiler's name for what it reports. */
const categories = {
  Config: "config",
  EffectSetState: "set-state-in-effect",
  ErrorBoundaries: "error-boundaries",
  Gating: "gating",
  Globals: "globals",
  Hooks: "hooks",
  Immutability: "immutability",
  IncompatibleLibrary: "incompatible-library",
  Invariant: "invariant",
  MemoDependencies: "memo-dependencies",
  PreserveManualMemo: "preserve-manual-memoization",
  Purity: "purity",
  Refs: "refs",
  RenderSetState: "set-state-in-render",
  StaticComponents: "static-components",
  Syntax: "syntax",
  Todo: "todo",
  UnsupportedSyntax: "unsupported-syntax",
  UseMemo: "use-memo",
};

/** As eslint-plugin-react-hooks sets it, for the rules above. */
const reactCompiler = {
  outputMode: "lint",
  reportDiagnostics: true,
  flowSuppressions: false,
  environment: {
    validateRefAccessDuringRender: true,
    validateNoSetStateInRender: true,
    validateNoSetStateInEffects: true,
    validateNoJsxInTryStatements: true,
    validateNoImpureFunctionsInRender: true,
    validateStaticComponents: true,
    validateNoFreezingKnownMutableFunctions: true,
    validateHooksUsage: true,
  },
};

/** What the compiler found in each file, which every rule asks for in turn. */
const found = new WeakMap();
function findings({ sourceCode, filename }) {
  const known = found.get(sourceCode);
  if (known) return known;
  const { errors } = transformSync(filename, sourceCode.text, { reactCompiler });
  // It counts in bytes, ESLint in characters: an "ø" is two of the one.
  const bytes = errors.length ? Buffer.from(sourceCode.text) : null;
  const locate = (offset) => sourceCode.getLocFromIndex(bytes.toString("utf8", 0, offset).length);
  const findings = errors
    .filter(({ code }) => code?.scope === "react-compiler")
    .map(({ code, message, helpMessage, labels: [at] }) => ({
      category: code.name,
      message: [message, at?.message, helpMessage].filter(Boolean).join(". "),
      loc: at ? { start: locate(at.start), end: locate(at.end) } : { line: 1, column: 0 },
    }));
  found.set(sourceCode, findings);
  return findings;
}

const rule = (category) => ({
  meta: { type: "problem", schema: [] },
  create(context) {
    for (const { message, loc } of findings(context).filter((finding) => finding.category === category))
      context.report({ message, loc });
    return {};
  },
});

/** The recommended rules that would still run the Babel version: a new one to add above. */
const missing = Object.keys(reactHooks.configs.recommended.rules)
  .map((name) => name.replace("react-hooks/", ""))
  .filter((name) => !["rules-of-hooks", "exhaustive-deps", ...Object.values(categories)].includes(name));
if (missing.length) throw new Error(`scripts/react-compiler-lint.mjs doesn't have react-hooks/${missing.join(", react-hooks/")}.`);

/** eslint-plugin-react-hooks, with the compiler's rules run by Oxc's. */
export default {
  // ESLint's cache goes by these: a new compiler lints anew.
  meta: { name: "react-hooks-oxc", version: `${reactHooks.meta.version}+${version}` },
  configs: reactHooks.configs,
  rules: {
    "rules-of-hooks": reactHooks.rules["rules-of-hooks"],
    "exhaustive-deps": reactHooks.rules["exhaustive-deps"],
    ...Object.fromEntries(Object.entries(categories).map(([category, name]) => [name, rule(category)])),
  },
};
