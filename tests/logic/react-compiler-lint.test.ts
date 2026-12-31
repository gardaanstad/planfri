import { expect, test } from "bun:test";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import plugin from "../../scripts/react-compiler-lint.mjs";

const lint = (code: string) =>
  new Linter()
    .verify(
      code,
      {
        files: ["**/*.tsx"],
        languageOptions: { parser: tseslint.parser as Linter.Parser, parserOptions: { ecmaFeatures: { jsx: true } } },
        plugins: { "react-hooks": plugin as never },
        rules: { "react-hooks/refs": "error", "react-hooks/immutability": "error" },
        linterOptions: { reportUnusedDisableDirectives: "error" },
      },
      "bane.tsx",
    )
    .map(({ ruleId, line, column }) => ({ ruleId, line, column }));

const component = (above: string) => `import { useRef } from "react";
// Få æøå før feilen, så tegn og byte ikke er det samme …
export function Bane() {
  const høyde = useRef(0);
  ${above}
  return <p>{høyde.current}</p>;
}
`;

test("the compiler's rules report under their own names, where the code is", () => {
  expect(lint(component(""))).toEqual([{ ruleId: "react-hooks/refs", line: 6, column: 14 }]);
});

test("a disable comment above the line holds, letters beyond ASCII before it or not", () => {
  const code = component("").replace("  return <p>{høyde.current}</p>;", "  // eslint-disable-next-line react-hooks/refs\n  return <p>{høyde.current}</p>;");
  expect(lint(code)).toEqual([]);
});
