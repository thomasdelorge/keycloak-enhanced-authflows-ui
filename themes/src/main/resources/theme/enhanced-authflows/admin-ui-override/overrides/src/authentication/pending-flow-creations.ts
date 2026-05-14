import type { AuthenticationProviderRepresentation } from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";

import type { Flow } from "./components/modals/AddSubFlowModal";

/** Queued add-execution / add-sub-flow applied on explicit Save (not sent to the server immediately). */
export type PendingFlowCreation =
  | {
      kind: "execution";
      clientKey: string;
      parentFlowAlias: string;
      provider: AuthenticationProviderRepresentation;
    }
  | {
      kind: "subflow";
      clientKey: string;
      parentFlowAlias: string;
      flow: Flow;
    };

export function newPendingCreationClientKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `pending-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}
