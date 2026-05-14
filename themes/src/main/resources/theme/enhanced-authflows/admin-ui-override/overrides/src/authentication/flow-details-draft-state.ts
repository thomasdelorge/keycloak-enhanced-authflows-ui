/**
 * Draft / unsaved-state helpers for the authentication flow editor.
 * Kept free of React and of admin-ui shell imports to limit churn when upstream
 * refactors FlowDetails.tsx layout or wiring.
 */
import type { AuthenticationProviderRepresentation } from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";
import type { ConfigDraftValue } from "./flow-details-editor-context";
import { stripDraftForOrderSync } from "./draft-pending-tree";
import {
  collectReparentDirtySubflowIds,
  collectStagedDeleteIds,
  findNodeById,
  orderIdsFromTreeExpanded,
} from "./flow-sibling-nav";
import type { ExecutionList, ExpandableExecution } from "./execution-model";

export const providerConditionFilter = (
  value: AuthenticationProviderRepresentation,
) => value.displayName?.startsWith("Condition ");

export function collectSubflowAliases(nodes: ExpandableExecution[]): string[] {
  const seen = new Set<string>();
  function walk(list: ExpandableExecution[]) {
    for (const n of list) {
      if (n.authenticationFlow && n.displayName) {
        if (
          !n.enhancedPendingCreation ||
          n.enhancedPendingCreation.kind === "subflow"
        ) {
          seen.add(n.displayName);
        }
        if (n.executionList?.length) walk(n.executionList);
      }
    }
  }
  walk(nodes);
  return [...seen].sort((a, b) => a.localeCompare(b));
}

export function collectRequirementMap(
  nodes: ExpandableExecution[],
  m: Record<string, string> = {},
): Record<string, string> {
  for (const n of nodes) {
    if (n.enhancedStagedDelete) {
      if (n.executionList?.length) collectRequirementMap(n.executionList, m);
      continue;
    }
    if (n.id && n.requirement) m[n.id] = n.requirement;
    if (n.executionList?.length) collectRequirementMap(n.executionList, m);
  }
  return m;
}

export function draftHasPendingCreation(nodes: ExpandableExecution[]): boolean {
  for (const n of nodes) {
    if (n.enhancedPendingCreation) return true;
    if (n.executionList?.length && draftHasPendingCreation(n.executionList)) {
      return true;
    }
  }
  return false;
}

export function draftSubflowMetaDiffersFromServer(
  draft: ExpandableExecution[],
  serverRoot: ExpandableExecution[],
): boolean {
  const walk = (list: ExpandableExecution[]): boolean => {
    for (const n of list) {
      if (
        n.authenticationFlow &&
        n.id &&
        !n.enhancedPendingCreation &&
        !n.enhancedStagedDelete
      ) {
        const s = findNodeById(serverRoot, n.id);
        if (
          s?.authenticationFlow &&
          ((n.displayName ?? "") !== (s.displayName ?? "") ||
            (n.description ?? "") !== (s.description ?? ""))
        ) {
          return true;
        }
      }
      if (n.executionList?.length && walk(n.executionList)) return true;
    }
    return false;
  };
  return walk(draft);
}

export function computeHasUnsavedChanges(
  draft: ExpandableExecution[] | undefined,
  serverEl: ExecutionList | undefined,
  pendingDeletes: string[],
  configDraft: Record<string, ConfigDraftValue>,
  flowAlias: string | undefined,
): boolean {
  if (!draft || !serverEl || !flowAlias) return false;
  if (pendingDeletes.length > 0) return true;
  if (collectStagedDeleteIds(draft).length > 0) return true;
  if (Object.keys(configDraft).length > 0) return true;
  if (draftHasPendingCreation(draft)) return true;

  const draftForOrder = stripDraftForOrderSync(draft, new Set());
  const wantOrder = orderIdsFromTreeExpanded(draftForOrder).join(",");
  const serverOrder = orderIdsFromTreeExpanded(serverEl.expandableList).join(
    ",",
  );
  if (wantOrder !== serverOrder) return true;

  const draftReq = collectRequirementMap(draft);
  const serverReq = collectRequirementMap(serverEl.expandableList);
  for (const execId of Object.keys(draftReq)) {
    if (execId.startsWith("ea-pending-")) continue;
    if (draftReq[execId] !== serverReq[execId]) return true;
  }

  if (draftSubflowMetaDiffersFromServer(draft, serverEl.expandableList)) {
    return true;
  }

  if (
    collectReparentDirtySubflowIds(
      draft,
      serverEl.expandableList,
      flowAlias,
    ).length > 0
  ) {
    return true;
  }

  return false;
}

/** When execution ids change server-side (reparent, subtree recreation), remap config draft keys. */
export function remapConfigDraftExecutionIds(
  draft: Record<string, ConfigDraftValue>,
  idChanges: Map<string, string>,
): Record<string, ConfigDraftValue> {
  if (idChanges.size === 0) return draft;
  const next: Record<string, ConfigDraftValue> = { ...draft };
  for (const [oldId, newId] of idChanges) {
    if (!Object.prototype.hasOwnProperty.call(next, oldId)) continue;
    const val = next[oldId];
    delete next[oldId];
    next[newId] = val;
  }
  return next;
}
