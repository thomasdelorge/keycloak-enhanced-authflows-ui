import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const authRoot = path.resolve(
  __dirname,
  "../themes/src/main/resources/theme/enhanced-authflows/admin-ui-override/overrides/src/authentication",
);
const addSubFlowStub = path.resolve(__dirname, "test-stubs/AddSubFlowModal.ts");

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.test.ts"],
  },
  resolve: {
    alias: {
      [path.join(authRoot, "components/modals/AddSubFlowModal")]: addSubFlowStub,
    },
  },
});
