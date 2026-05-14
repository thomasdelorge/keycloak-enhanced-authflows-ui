/**
 * Pure helpers for save / server order sync in FlowDetails.
 * Keeps IO and React state in the component; logic and messages live here for tests and upgrades.
 */
import type { ExpandableExecution } from "./execution-model";
import type { SiblingContext } from "./flow-sibling-nav";

/** Max inner raise/lower attempts per mismatch (matches previous inline cap). */
export function syncOrderRaiseLowerInnerCap(flatLen: number): number {
  return Math.min(flatLen + 5, 40);
}

export function indexExpandableExecutionsById(
  nodes: ExpandableExecution[],
): Map<string, ExpandableExecution> {
  const map = new Map<string, ExpandableExecution>();
  const walk = (list: ExpandableExecution[]) => {
    for (const n of list) {
      if (n.id) map.set(n.id, n);
      if (n.executionList?.length) walk(n.executionList);
    }
  };
  walk(nodes);
  return map;
}

/** True when flat id lists differ as multisets (length or membership). */
export function flatExecutionOrderIdSetsDiffer(
  cur: readonly string[],
  want: readonly string[],
): boolean {
  const curSet = new Set(cur);
  const wantSet = new Set(want);
  if (curSet.size !== wantSet.size) return true;
  for (const id of curSet) {
    if (!wantSet.has(id)) return true;
  }
  return false;
}

/**
 * Index of first position where flat orders differ.
 * When orders are identical, returns cur.length (== want.length when lengths match).
 */
export function findFirstFlatOrderMismatchIndex(
  cur: readonly string[],
  want: readonly string[],
): number {
  let i = 0;
  while (i < cur.length && i < want.length && cur[i] === want[i]) {
    i++;
  }
  return i;
}

/**
 * Execution ids whose draft requirement differs from server and server row is still DISABLED.
 * Used before order sync so raise/lower is not a no-op on DISABLED rows.
 */
export function listExecIdsWhereDraftChangesDisabledServerRequirement(
  draftReq: Record<string, string>,
  serverReq: Record<string, string>,
): string[] {
  const out: string[] = [];
  for (const execId of Object.keys(draftReq)) {
    if (execId.startsWith("ea-pending-")) continue;
    if (draftReq[execId] === serverReq[execId]) continue;
    if (serverReq[execId] !== "DISABLED") continue;
    out.push(execId);
  }
  return out;
}

/** Draft requirement changes vs server (excluding pending client ids). */
export function collectPendingRequirementUpdates(
  draftReq: Record<string, string>,
  serverReq: Record<string, string>,
): { execId: string; requirement: string }[] {
  const out: { execId: string; requirement: string }[] = [];
  for (const execId of Object.keys(draftReq)) {
    if (execId.startsWith("ea-pending-")) continue;
    if (draftReq[execId] === serverReq[execId]) continue;
    out.push({ execId, requirement: draftReq[execId]! });
  }
  return out;
}

export function formatSyncOrderNoProgressMessage(opts: {
  label: string;
  wantId: string;
  wantFlatIndex: number;
  currentFlatIndex: number;
  siblingContext: SiblingContext | null;
}): string {
  const { label, wantId, wantFlatIndex, currentFlatIndex, siblingContext } =
    opts;
  const sibPart = siblingContext
    ? `Under parent flow: sibling position ${siblingContext.index + 1}/${siblingContext.siblings.length} (1=first).`
    : "";
  const noopHint =
    siblingContext?.index === 0
      ? "Keycloak raise-priority is a silent no-op when this execution is already first among its siblings; the flat list can still show other branches above because order is depth-first across the whole tree."
      : siblingContext &&
          siblingContext.index === siblingContext.siblings.length - 1
        ? "Keycloak lower-priority is a silent no-op when this execution is already last among its siblings."
        : "Raise/lower only swaps priority with one adjacent sibling under the same parent; the API does not sort by REQUIRED vs ALTERNATIVE.";
  return `syncOrder: no flat order change after raise/lower on "${label}" (${wantId}). Wanted flat index ${wantFlatIndex}, had ${currentFlatIndex}. ${sibPart} ${noopHint} If the row was DISABLED on the server, Save should apply requirement changes before order; otherwise try smaller moves or reorder siblings under the same sub-flow first.`;
}
