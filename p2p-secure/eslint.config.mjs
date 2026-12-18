import js from "@eslint/js";
import globals from "globals";

export default [
  js.configs.recommended,
  {
    files: ["src/**/*.js", "tests/**/*.js"],
    languageOptions: { sourceType: "commonjs", globals: globals.node },
    rules: { "no-empty": ["error", { allowEmptyCatch: true }] },
  },
  {
    files: ["src/ui/renderer.js", "src/ui/calls.js", "src/ui/invites.js", "src/ui/webrtc.js", "src/ui/diagnostics.js"],
    languageOptions: { sourceType: "script", globals: globals.browser },
  },
  {
    files: ["src/crypto/**/*.js", "src/identity/**/*.js", "src/onion/**/*.js"],
    rules: {
      "no-restricted-properties": ["error", {
        object: "Math",
        property: "random",
        message: "Use crypto.randomBytes() ou o RNG do libsodium.",
      }],
    },
  },
];
