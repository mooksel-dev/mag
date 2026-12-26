import eslint from "@eslint/js";
import stylistic from "@stylistic/eslint-plugin";
import { defineConfig } from "eslint/config";
import unusedImports from "eslint-plugin-unused-imports";
import globals from "globals";
import tseslint from "typescript-eslint";

// Enforces the code rules of CONTRIBUTING.md. Only the globals of each runtime at the end are mag's own.

const namingConvention = functionFormat => [
  "error",
  {
    selector: "variable",
    modifiers: ["const", "global"],
    format: ["UPPER_CASE"],
  },
  {
    selector: "variable",
    modifiers: ["const", "global"],
    types: ["function"],
    format: functionFormat,
  },
  {
    selector: "variable",
    modifiers: ["destructured"],
    format: null,
  },
];

const STYLE_SYNTAX = [
  {
    selector: "FunctionDeclaration",
    message: "No `function` declarations: use an arrow function, `const f = (...) => ...`.",
  },
  {
    selector: ":not(Property[method=true], MethodDefinition) > FunctionExpression",
    message: "No `function` expressions: use an arrow function (method shorthand in object literals is fine).",
  },
  {
    selector: "ObjectExpression > Property[method=false] > ArrowFunctionExpression",
    message: "Object members are methods: write `name() { ... }`, not `name: () => ...`.",
  },
  {
    selector: "ClassDeclaration",
    message: "No classes: use a type plus a factory function that returns an object.",
  },
  {
    selector: "ClassExpression",
    message: "No classes: use a type plus a factory function that returns an object.",
  },
  {
    selector: "TSPropertySignature:not([readonly=true])",
    message: "Properties are `readonly`. If this one must be mutable, add `// eslint-disable-next-line no-restricted-syntax -- <why>`.",
  },
  {
    selector: "TSIndexSignature:not([readonly=true])",
    message: "Index signatures are `readonly`. If this one must be mutable, add `// eslint-disable-next-line no-restricted-syntax -- <why>`.",
  },
];

export default defineConfig(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "out",
      "site/public",
    ],
  },
  eslint.configs.recommended,
  tseslint.configs.recommended,
  {
    plugins: {
      "unused-imports": unusedImports,
    },
    rules: {
      "unused-imports/no-unused-imports": "error",
      "no-console": "error",
      "no-warning-comments": "warn",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  {
    rules: {
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/method-signature-style": ["error", "method"],
      "object-shorthand": ["error", "always", { avoidExplicitReturnArrows: true }],
      "no-restricted-syntax": ["error", ...STYLE_SYNTAX],
    },
  },
  // Needs type information (is this const a function?)
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/naming-convention": namingConvention(["camelCase"]),
    },
  },
  // React components are functions named in PascalCase; one written without JSX, so that a test can load it, is a .ts file
  {
    files: ["**/*.tsx", "src/renderer/**/*.ts"],
    rules: {
      "@typescript-eslint/naming-convention": namingConvention(["camelCase", "PascalCase"]),
    },
  },
  // Stylistic configuration
  stylistic.configs.customize({
    indent: 2,
    quotes: "double",
    semi: true,
    jsx: true,
    quoteProps: "as-needed",
    braceStyle: "1tbs",
  }),
  // Globals of each runtime: the window, Node, and what both run
  { files: ["src/renderer/**", "src/shared/**", "site/shots/**"], languageOptions: { globals: globals.browser } },
  {
    files: ["src/main/**", "src/preload/**", "src/shared/**", "src/**/*.test.ts", "scripts/**", "site/shots/**", "*.config.{js,mjs,ts}"],
    languageOptions: { globals: globals.node },
  },
  // The scripts are run by hand and say what they did; the hook of electron-builder is loaded with require
  { files: ["scripts/**", "site/shots/**"], rules: { "no-console": "off" } },
  { files: ["**/*.cjs"], rules: { "@typescript-eslint/no-require-imports": "off" } },
);
