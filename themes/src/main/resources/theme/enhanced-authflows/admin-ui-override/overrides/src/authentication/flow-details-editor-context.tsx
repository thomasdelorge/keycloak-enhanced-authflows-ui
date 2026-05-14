import type AuthenticatorConfigRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";
import { createContext, useContext } from "react";

export type ConfigDraftValue =
  | AuthenticatorConfigRepresentation
  | "DELETE"
  | undefined;

export type FlowEditorContextType = {
  configDraft: Record<string, ConfigDraftValue>;
  setConfigDraft: (executionId: string, value: ConfigDraftValue) => void;
};

const FlowEditorContext = createContext<FlowEditorContextType | null>(null);

export function useFlowEditorConfig() {
  const c = useContext(FlowEditorContext);
  return c;
}

export { FlowEditorContext };
