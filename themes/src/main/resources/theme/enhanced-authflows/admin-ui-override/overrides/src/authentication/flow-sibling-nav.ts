/* Sibling navigation in the execution tree (replaces DnD ordering). */

import type AuthenticationExecutionInfoRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticationExecutionInfoRepresentation";
import type { ExpandableExecution } from "./execution-model";

/** Id order matches flat API order `GET .../flows/{alias}/executions`. */
export function executionFlatIdOrderFromApi(
  rows: AuthenticationExecutionInfoRepresentation[],
): string[] {
  return rows.map((r) => r.id!).filter(Boolean);
}

export type SiblingContext = {
  parent: ExpandableExecution | null;
  siblings: ExpandableExecution[];
  index: number;
};

export function findSiblingContext(
  root: ExpandableExecution[],
  targetId: string,
): SiblingContext | null {
  function search(
    list: ExpandableExecution[],
    parent: ExpandableExecution | null,
  ): SiblingContext | null {
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === targetId) {
        return { parent, siblings: list, index: i };
      }
      const ex = list[i];
      if (ex.executionList?.length) {
        const found = search(ex.executionList, ex);
        if (found) return found;
      }
    }
    return null;
  }
  return search(root, null);
}

export function deepCloneExpandableList(
  list: ExpandableExecution[],
): ExpandableExecution[] {
  return list.map((ex) => ({
    ...ex,
    executionList: ex.executionList?.length
      ? deepCloneExpandableList(ex.executionList)
      : undefined,
  }));
}

/** Restore `isCollapsed` from previous tree (same ids) after server reload. */
export function applyCollapsedFromPrevious(
  next: ExpandableExecution[],
  prev: ExpandableExecution[] | undefined,
): void {
  if (!prev?.length) return;
  const collapsedById = new Map<string, boolean>();
  function collect(list: ExpandableExecution[]) {
    for (const n of list) {
      if (n.id != null) collapsedById.set(n.id, !!n.isCollapsed);
      if (n.executionList?.length) collect(n.executionList);
    }
  }
  collect(prev);
  function apply(list: ExpandableExecution[]) {
    for (const n of list) {
      if (n.id != null && collapsedById.has(n.id)) {
        n.isCollapsed = collapsedById.get(n.id)!;
      }
      if (n.executionList?.length) apply(n.executionList);
    }
  }
  apply(next);
}

/** Full DFS ignoring collapse (matches server after fetch). */
export function orderIdsFromTreeExpanded(list: ExpandableExecution[]): string[] {
  const result: string[] = [];
  for (const row of list) {
    result.push(row.id!);
    if (row.executionList?.length) {
      result.push(...orderIdsFromTreeExpanded(row.executionList));
    }
  }
  return result;
}

/** DFS id order (aligned with ExecutionList.order for same collapsed state). */
export function orderIdsFromTree(list: ExpandableExecution[]): string[] {
  const result: string[] = [];
  for (const row of list) {
    result.push(row.id!);
    if (row.executionList?.length && !row.isCollapsed) {
      result.push(...orderIdsFromTree(row.executionList));
    }
  }
  return result;
}

const ALLOW_ACCESS_PROVIDER = "allow-access-authenticator";

/** Client-side ordering rules (raise/lower API does not enforce these). */
export function validateSiblingExecutionOrder(
  siblings: ExpandableExecution[],
): boolean {
  const allowIdx = siblings.findIndex(
    (e) => e.providerId === ALLOW_ACCESS_PROVIDER,
  );
  if (allowIdx !== -1) {
    if (allowIdx !== siblings.length - 1) return false;
  }
  return true;
}

/**
 * Rows Keycloak excludes before splitting sibling list into required vs alternative
 * ({@code DefaultAuthenticationFlow.fillListsOfExecutions}).
 */
export function isConditionalAuthenticatorRow(ex: ExpandableExecution): boolean {
  if (ex.authenticationFlow) return false;
  const pid = ex.providerId ?? "";
  if (pid.startsWith("conditional-")) return true;
  const dn = ex.displayName ?? "";
  return dn.startsWith("Condition ");
}

/**
 * Same sibling list has both ALTERNATIVE and (REQUIRED or CONDITIONAL) among executions
 * Keycloak would process, mirroring {@code DefaultAuthenticationFlow.fillListsOfExecutions}
 * (conditional authenticator rows are ignored; DISABLED entries do not join either list).
 */
export function siblingGroupHasAlternativeRequiredConflict(
  siblings: ExpandableExecution[],
): boolean {
  let hasAlternative = false;
  let hasRequiredSide = false;
  for (const ex of siblings) {
    if (ex.enhancedStagedDelete) continue;
    if (isConditionalAuthenticatorRow(ex)) continue;
    const r = ex.requirement;
    if (r === "DISABLED") continue;
    if (r === "ALTERNATIVE") hasAlternative = true;
    if (r === "REQUIRED" || r === "CONDITIONAL") hasRequiredSide = true;
    if (hasAlternative && hasRequiredSide) return true;
  }
  return false;
}

/** True if any direct child list in the tree violates Keycloak sibling requirement rules. */
export function expandableTreeHasSiblingRequirementMixConflict(
  nodes: ExpandableExecution[],
): boolean {
  if (siblingGroupHasAlternativeRequiredConflict(nodes)) return true;
  for (const n of nodes) {
    if (n.executionList?.length) {
      if (expandableTreeHasSiblingRequirementMixConflict(n.executionList)) {
        return true;
      }
    }
  }
  return false;
}

function wouldSiblingMoveBeValid(
  ctx: SiblingContext,
  direction: "up" | "down",
): boolean {
  const { siblings, index } = ctx;
  if (direction === "up" && index === 0) return false;
  if (direction === "down" && index === siblings.length - 1) return false;

  const after = siblings.slice();
  if (direction === "up") {
    [after[index - 1], after[index]] = [after[index], after[index - 1]!];
  } else {
    [after[index], after[index + 1]] = [after[index + 1]!, after[index]];
  }
  const currentOk = validateSiblingExecutionOrder(siblings);
  if (!currentOk) return true;
  return validateSiblingExecutionOrder(after);
}

export function moveSiblingInTree(
  root: ExpandableExecution[],
  targetId: string,
  direction: "up" | "down",
): boolean {
  const ctx = findSiblingContext(root, targetId);
  if (!ctx || !wouldSiblingMoveBeValid(ctx, direction)) return false;
  const { siblings, index } = ctx;
  if (direction === "up") {
    [siblings[index - 1], siblings[index]] = [
      siblings[index],
      siblings[index - 1],
    ];
  } else {
    [siblings[index], siblings[index + 1]] = [
      siblings[index + 1],
      siblings[index],
    ];
  }
  return true;
}

export function buildOrderAfterSiblingMove(
  root: ExpandableExecution[],
  targetId: string,
  direction: "up" | "down",
): string[] | null {
  const cloned = deepCloneExpandableList(root);
  if (!moveSiblingInTree(cloned, targetId, direction)) return null;
  return orderIdsFromTree(cloned);
}

export function canMoveSibling(
  root: ExpandableExecution[],
  targetId: string,
  direction: "up" | "down",
): boolean {
  const ctx = findSiblingContext(root, targetId);
  if (!ctx) return false;
  return wouldSiblingMoveBeValid(ctx, direction);
}

export function findNodeById(
  list: ExpandableExecution[],
  id: string,
): ExpandableExecution | null {
  for (const n of list) {
    if (n.id === id) return n;
    if (n.executionList?.length) {
      const f = findNodeById(n.executionList, id);
      if (f) return f;
    }
  }
  return null;
}

/** Sub-flow row (`authenticationFlow`) whose `displayName` equals `alias`. */
export function findSubflowByDisplayName(
  list: ExpandableExecution[],
  alias: string,
): ExpandableExecution | undefined {
  for (const n of list) {
    if (n.authenticationFlow && n.displayName === alias) return n;
    if (n.executionList?.length) {
      const f = findSubflowByDisplayName(n.executionList, alias);
      if (f) return f;
    }
  }
  return undefined;
}

/** Nested sub-flow aliases under this node (excluding the node itself). */
export function collectDescendantSubflowAliases(
  subflowRoot: ExpandableExecution,
): Set<string> {
  const out = new Set<string>();
  const walk = (nodes: ExpandableExecution[]) => {
    for (const n of nodes) {
      if (n.authenticationFlow && n.displayName) out.add(n.displayName);
      if (n.executionList?.length) walk(n.executionList);
    }
  };
  if (subflowRoot.executionList?.length) {
    walk(subflowRoot.executionList);
  }
  return out;
}

/** DFS post-order: children before parent (safe for nested `delExecution`). */
export function postOrderPendingDeleteIds(
  pending: Iterable<string>,
  roots: ExpandableExecution[],
): string[] {
  const pendingSet = new Set(pending);
  const ordered: string[] = [];
  const walk = (list: ExpandableExecution[]) => {
    for (const n of list) {
      if (n.executionList?.length) walk(n.executionList);
      if (n.id && pendingSet.has(n.id)) ordered.push(n.id);
    }
  };
  walk(roots);
  return ordered;
}

/** Removes the first node with `targetId` at any depth (and its nested list). */
export function removeExecutionNodeByIdFromTree(
  nodes: ExpandableExecution[],
  targetId: string,
): ExpandableExecution[] {
  return nodes
    .filter((n) => n.id !== targetId)
    .map((n) => ({
      ...n,
      executionList: n.executionList?.length
        ? removeExecutionNodeByIdFromTree(n.executionList, targetId)
        : undefined,
    }));
}

export function collectAllExecutionIdsInSubtree(
  node: ExpandableExecution,
): string[] {
  const ids: string[] = [];
  if (node.id) ids.push(node.id);
  if (node.executionList?.length) {
    for (const c of node.executionList) {
      ids.push(...collectAllExecutionIdsInSubtree(c));
    }
  }
  return ids;
}

/** Ids of rows marked for removal in the draft (still present on server until Save). */
export function collectStagedDeleteIds(roots: ExpandableExecution[]): string[] {
  const out: string[] = [];
  const walk = (list: ExpandableExecution[]) => {
    for (const n of list) {
      if (n.id && n.enhancedStagedDelete) out.push(n.id);
      if (n.executionList?.length) walk(n.executionList);
    }
  };
  walk(roots);
  return out;
}

function relabelExecutionLevels(node: ExpandableExecution, baseLevel: number): void {
  node.level = baseLevel;
  if (node.executionList?.length) {
    for (const c of node.executionList) {
      relabelExecutionLevels(c, baseLevel + 1);
    }
  }
}

/**
 * Move a sub-flow row (and its subtree) under another parent in the draft tree only.
 * @returns false if the node is missing, parent is invalid, or move would create a cycle.
 */
export function moveSubflowToParentInDraft(
  root: ExpandableExecution[],
  movedExecutionId: string,
  targetParentFlowAlias: string,
  rootFlowAlias: string,
): boolean {
  const node = findNodeById(root, movedExecutionId);
  if (!node?.authenticationFlow) return false;
  const ctx = findSiblingContext(root, movedExecutionId);
  if (!ctx) return false;

  const currentParentAlias = ctx.parent?.displayName ?? rootFlowAlias;
  if (currentParentAlias === targetParentFlowAlias) return true;

  const descendants = collectDescendantSubflowAliases(node);
  if (
    targetParentFlowAlias !== rootFlowAlias &&
    descendants.has(targetParentFlowAlias)
  ) {
    return false;
  }

  const { siblings, index } = ctx;
  const [removed] = siblings.splice(index, 1);
  if (!removed) return false;

  if (targetParentFlowAlias === rootFlowAlias) {
    const topLevel = root.length ? (root[0]!.level ?? 0) : 0;
    removed.level = topLevel;
    root.push(removed);
    relabelExecutionLevels(removed, topLevel);
    return true;
  }

  const parentTarget = findSubflowByDisplayName(root, targetParentFlowAlias);
  if (!parentTarget) {
    siblings.splice(index, 0, removed);
    return false;
  }
  if (!parentTarget.executionList) parentTarget.executionList = [];
  const newLevel = (parentTarget.level ?? 0) + 1;
  removed.level = newLevel;
  parentTarget.executionList.push(removed);
  relabelExecutionLevels(removed, newLevel);
  return true;
}

/** Parent flow alias: root flow alias when the row is top-level. */
export function parentFlowAliasForExecution(
  root: ExpandableExecution[],
  execId: string,
  rootFlowAlias: string,
): string | null {
  const ctx = findSiblingContext(root, execId);
  if (!ctx) return null;
  if (ctx.parent?.displayName) return ctx.parent.displayName;
  return rootFlowAlias;
}

/**
 * Structural parent identity for reparent detection (stable across renames).
 * Top-level rows under the root execution list use `root:<rootFlowAlias>`.
 * Nested rows use `node:<parentExecutionId>`.
 */
export function parentStructuralKeyForExecution(
  root: ExpandableExecution[],
  execId: string,
  rootFlowAlias: string,
): string | null {
  const ctx = findSiblingContext(root, execId);
  if (!ctx) return null;
  if (!ctx.parent) {
    return `root:${rootFlowAlias}`;
  }
  const pid = ctx.parent.id;
  if (!pid) return null;
  return `node:${pid}`;
}

export function isSubflowReparentDirtyVsServer(
  execution: ExpandableExecution,
  draftRoot: ExpandableExecution[],
  serverRoot: ExpandableExecution[] | undefined,
  rootFlowAlias: string,
): boolean {
  if (
    !execution.authenticationFlow ||
    !execution.id ||
    execution.enhancedPendingCreation ||
    execution.enhancedStagedDelete
  ) {
    return false;
  }
  if (!serverRoot) return false;
  const dk = parentStructuralKeyForExecution(
    draftRoot,
    execution.id,
    rootFlowAlias,
  );
  const sk = parentStructuralKeyForExecution(
    serverRoot,
    execution.id,
    rootFlowAlias,
  );
  if (dk == null || sk == null) return false;
  return dk !== sk;
}

/** Pending sub-flow: parent in draft differs from the parent captured when the row was queued. */
export function isPendingSubflowReparentDirtyInDraft(
  execution: ExpandableExecution,
  draftRoot: ExpandableExecution[],
  rootFlowAlias: string,
): boolean {
  const p = execution.enhancedPendingCreation;
  if (p?.kind !== "subflow" || !execution.id) return false;
  const current = parentFlowAliasForExecution(
    draftRoot,
    execution.id,
    rootFlowAlias,
  );
  if (current == null) return false;
  return current !== p.parentFlowAlias;
}

/** Depth of a row (0 = top-level under root list). */
export function executionDepthUnderRoot(
  root: ExpandableExecution[],
  execId: string,
): number {
  let depth = 0;
  let curId: string | undefined = execId;
  const seen = new Set<string>();
  while (curId && !seen.has(curId)) {
    seen.add(curId);
    const ctx = findSiblingContext(root, curId);
    if (!ctx) return depth;
    if (!ctx.parent) return depth;
    depth += 1;
    curId = ctx.parent.id ?? undefined;
  }
  return depth;
}

export function collectReparentDirtySubflowIds(
  draft: ExpandableExecution[],
  server: ExpandableExecution[],
  rootAlias: string,
): string[] {
  const out: string[] = [];
  const walk = (list: ExpandableExecution[]) => {
    for (const n of list) {
      if (
        n.authenticationFlow &&
        n.id &&
        !n.enhancedPendingCreation &&
        !n.enhancedStagedDelete &&
        isSubflowReparentDirtyVsServer(n, draft, server, rootAlias)
      ) {
        out.push(n.id);
      }
      if (n.executionList?.length) walk(n.executionList);
    }
  };
  walk(draft);
  return out;
}

function siblingStableKeyForIdSync(n: ExpandableExecution): string {
  const kind = n.authenticationFlow ? "F" : "E";
  return `${kind}|${n.displayName ?? ""}|${n.providerId ?? ""}`;
}

/**
 * After server-side structural changes, align draft execution ids with the server tree
 * by matching siblings (skips pending-creation rows on the draft side).
 *
 * Returns a map oldExecutionId → newExecutionId for rows whose id changed (e.g. after
 * reparent / Keycloak subtree recreation). Callers must remap side maps keyed by execution id
 * (authenticator config drafts, etc.).
 */
export function syncDraftExecutionIdsFromServerTree(
  draft: ExpandableExecution[],
  server: ExpandableExecution[],
): Map<string, string> {
  const idChanges = new Map<string, string>();
  const usedServerIds = new Set<string>();
  for (const d of draft) {
    if (d.enhancedPendingCreation) continue;
    const match = server.find(
      (s) =>
        s.id &&
        !usedServerIds.has(s.id) &&
        siblingStableKeyForIdSync(s) === siblingStableKeyForIdSync(d),
    );
    if (!match?.id || !d.id) continue;
    usedServerIds.add(match.id);
    if (d.id !== match.id) {
      idChanges.set(d.id, match.id);
    }
    d.id = match.id;
    if (d.executionList?.length && match.executionList?.length) {
      const nested = syncDraftExecutionIdsFromServerTree(
        d.executionList,
        match.executionList,
      );
      for (const [oldId, newId] of nested) {
        idChanges.set(oldId, newId);
      }
    }
  }
  return idChanges;
}

/** Strip UI-only fields before Admin API updateExecution. */
export function toAdminUpdateExecutionPayload(
  serverNode: ExpandableExecution,
  patch: Partial<
    Pick<ExpandableExecution, "displayName" | "description" | "requirement">
  >,
): Record<string, unknown> {
  const merged: ExpandableExecution = { ...serverNode, ...patch };
  if (
    merged.authenticationFlow &&
    (!merged.flowId || !merged.requirement || !merged.id)
  ) {
    throw new Error(
      "Sub-flow execution payload is missing id, flowId, or requirement; refusing updateExecution (server tree may be out of sync).",
    );
  }
  const {
    executionList: _el,
    isCollapsed: _ic,
    enhancedStagedDelete: _sd,
    enhancedPendingCreation: _pc,
    ...rest
  } = merged;
  return rest as Record<string, unknown>;
}
