/**
 * Vitest-only stub: satisfies `import type { Flow } from "./components/modals/AddSubFlowModal"`
 * from `pending-flow-creations.ts` (pulled in via `execution-model.ts`).
 * Upstream ships the real modal; it is not part of this repo's overrides tree.
 */
export type Flow = {
  name: string;
  description: string;
  type: "basic-flow" | "form-flow";
  provider: string;
};
