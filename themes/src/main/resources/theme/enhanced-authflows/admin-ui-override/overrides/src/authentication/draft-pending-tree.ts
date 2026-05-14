/* Helpers for staged flow executions (inline draft tree, applied on Save). */

import type AuthenticationExecutionInfoRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticationExecutionInfoRepresentation";

import {
  deepCloneExpandableList,
  findSubflowByDisplayName,
} from "./flow-sibling-nav";
import type { ExpandableExecution } from "./execution-model";
import type { PendingFlowCreation } from "./pending-flow-creations";

export const EA_PENDING_ID_PREFIX = "ea-pending-";

export function pendingCreationNodeId(clientKey: string): string {
  return `${EA_PENDING_ID_PREFIX}${clientKey}`;
}

export function isPendingCreationId(id: string | undefined): boolean {
  return !!id && id.startsWith(EA_PENDING_ID_PREFIX);
}

export function buildPendingExecutionExpandable(
  creation: Extract<PendingFlowCreation, { kind: "execution" }>,
): ExpandableExecution {
  const id = pendingCreationNodeId(creation.clientKey);
  const providerMeta = creation.provider as typeof creation.provider & {
    configurable?: boolean;
  };
  return {
    id,
    displayName: creation.provider.displayName ?? creation.provider.id,
    providerId: creation.provider.id,
    requirement: "DISABLED",
    requirementChoices: [
      "REQUIRED",
      "ALTERNATIVE",
      "DISABLED",
      "CONDITIONAL",
    ],
    /** Provider list often omits `configurable`; treat unknown as true so config UI matches post-Save. */
    configurable: providerMeta.configurable !== false,
    authenticationFlow: false,
    isCollapsed: false,
    level: 0,
    enhancedPendingCreation: creation,
  } as ExpandableExecution;
}

export function buildPendingSubflowExpandable(
  creation: Extract<PendingFlowCreation, { kind: "subflow" }>,
): ExpandableExecution {
  const id = pendingCreationNodeId(creation.clientKey);
  return {
    id,
    displayName: creation.flow.name,
    description: creation.flow.description,
    providerId: creation.flow.provider,
    authenticationFlow: true,
    requirement: "DISABLED",
    requirementChoices: [
      "REQUIRED",
      "ALTERNATIVE",
      "DISABLED",
      "CONDITIONAL",
    ],
    isCollapsed: false,
    level: 0,
    executionList: [],
    enhancedPendingCreation: creation,
  } as ExpandableExecution;
}

/**
 * Append a synthetic pending node under the root flow or a sub-flow (by displayName alias).
 */
export function appendPendingNodeToDraftTree(
  root: ExpandableExecution[],
  rootFlowAlias: string,
  parentFlowAlias: string,
  node: ExpandableExecution,
): boolean {
  if (parentFlowAlias === rootFlowAlias) {
    const topLevel = root.length ? (root[0]!.level ?? 0) : 0;
    node.level = topLevel;
    root.push(node);
    return true;
  }
  const parent = findSubflowByDisplayName(root, parentFlowAlias);
  if (!parent) return false;
  if (!parent.executionList) parent.executionList = [];
  node.level = (parent.level ?? 0) + 1;
  parent.executionList.push(node);
  return true;
}

/**
 * Clone of the draft tree with rows removed that must not participate in server order sync:
 * ids already deleted on the server in this Save pass, and pending-creation placeholders.
 */
export function stripDraftForOrderSync(
  roots: ExpandableExecution[],
  serverDeletedIds: Set<string>,
): ExpandableExecution[] {
  function stripList(list: ExpandableExecution[]): ExpandableExecution[] {
    const out: ExpandableExecution[] = [];
    for (const n of list) {
      if (n.id && serverDeletedIds.has(n.id)) continue;
      if (n.enhancedPendingCreation) continue;
      const copy = { ...n };
      if (n.executionList?.length) {
        copy.executionList = stripList(n.executionList);
      }
      out.push(copy);
    }
    return out;
  }
  return stripList(deepCloneExpandableList(roots));
}

/** DFS tree order: pending creations as they appear in the draft (for deterministic Save flush).
 * `parentFlowAlias` is taken from the current tree (parent container alias), not from the queued
 * payload, so renames of parent sub-flows in the draft still flush to the correct Keycloak `flow` param.
 */
export function collectPendingCreationPayloadsForSave(
  roots: ExpandableExecution[],
  rootFlowAlias: string,
): PendingFlowCreation[] {
  const out: PendingFlowCreation[] = [];
  const walk = (list: ExpandableExecution[], parentFlowAlias: string) => {
    for (const n of list) {
      if (n.enhancedPendingCreation) {
        const p = n.enhancedPendingCreation;
        if (p.kind === "subflow") {
          out.push({
            ...p,
            parentFlowAlias,
            flow: {
              ...p.flow,
              name: n.displayName ?? p.flow.name,
              description: n.description ?? p.flow.description,
            },
          });
        } else {
          out.push({
            ...p,
            parentFlowAlias,
            provider: p.provider,
          });
        }
      }
      if (n.executionList?.length) {
        const childParent =
          n.authenticationFlow && n.displayName
            ? n.displayName
            : parentFlowAlias;
        walk(n.executionList, childParent);
      }
    }
  };
  walk(roots, rootFlowAlias);
  return out;
}

/**
 * Flat `getExecutions` rows: last matching sub-flow row wins (newly appended alias).
 */
export function findSubflowExecutionIdInFlatRows(
  rows: AuthenticationExecutionInfoRepresentation[],
  subflowDisplayName: string,
): string | undefined {
  let last: string | undefined;
  for (const r of rows) {
    if (r.authenticationFlow && r.displayName === subflowDisplayName && r.id) {
      last = r.id;
    }
  }
  return last;
}

/** Replace synthetic pending ids with server ids after flush (drops enhancedPendingCreation on mapped nodes). */
export function remapPendingCreationServerIdsInTree(
  roots: ExpandableExecution[],
  pendingIdToServerId: Map<string, string>,
): ExpandableExecution[] {
  function remapList(list: ExpandableExecution[]): ExpandableExecution[] {
    return list.map((n) => {
      const mapped =
        n.id != null ? pendingIdToServerId.get(n.id) : undefined;
      const next =
        mapped != null
          ? ({
              ...n,
              id: mapped,
              enhancedPendingCreation: undefined,
            } as ExpandableExecution)
          : ({ ...n } as ExpandableExecution);
      if (n.executionList?.length) {
        next.executionList = remapList(n.executionList);
      }
      return next;
    });
  }
  return remapList(deepCloneExpandableList(roots));
}
