import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["app/dist/**", "src-tauri/**", "node_modules/**", "tools/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
