/**
 * Drives Keycloak authentication execution flat-order sync (raise/lower loop).
 * Injectable IO for tests; FlowDetails wires adminClient + refs.
 */
import type AuthenticationExecutionInfoRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticationExecutionInfoRepresentation";
import { ExecutionList } from "./execution-model";
import {
  executionFlatIdOrderFromApi,
  findSiblingContext,
} from "./flow-sibling-nav";
import {
  findFirstFlatOrderMismatchIndex,
  flatExecutionOrderIdSetsDiffer,
  formatSyncOrderNoProgressMessage,
  syncOrderRaiseLowerInnerCap,
} from "./flow-details-server-sync-pure";

/** Default total budget for GET + raise + lower (matches FlowDetails). */
export const ORDER_SYNC_API_BUDGET_DEFAULT = 280;

/** Default max outer iterations (matches FlowDetails). */
export const ORDER_SYNC_MAX_OUTER_STEPS_DEFAULT = 120;

export type AuthenticationOrderSyncDeps = {
  getRows: () => Promise<AuthenticationExecutionInfoRepresentation[]>;
  raisePriority: (id: string) => Promise<void>;
  lowerPriority: (id: string) => Promise<void>;
  /**
   * Called when the runner would update `serverListRef` in FlowDetails:
   * after the initial fetch, at each outer-loop start, and after a successful outer step.
   */
  onRowsRefresh?: (rows: AuthenticationExecutionInfoRepresentation[]) => void;
  onError: (error: unknown) => void;
};

export type RunAuthenticationOrderSyncOptions = {
  wantExpanded: string[];
  deps: AuthenticationOrderSyncDeps;
  apiBudget?: number;
  maxOuterSteps?: number;
};

function fail(
  deps: AuthenticationOrderSyncDeps,
  message: string,
): false {
  deps.onError(new Error(message));
  return false;
}

/**
 * Returns true when server flat id order matches `wantExpanded`.
 * @param wantExpanded from `orderIdsFromTreeExpanded(draftSource)`
 */
export async function runAuthenticationOrderSync(
  opts: RunAuthenticationOrderSyncOptions,
): Promise<boolean> {
  const {
    wantExpanded,
    deps,
    apiBudget = ORDER_SYNC_API_BUDGET_DEFAULT,
    maxOuterSteps = ORDER_SYNC_MAX_OUTER_STEPS_DEFAULT,
  } = opts;

  const wantSig = wantExpanded.join(",");

  let rows = await deps.getRows();
  deps.onRowsRefresh?.(rows);
  if (executionFlatIdOrderFromApi(rows).join(",") === wantSig) {
    return true;
  }

  let apiBudgetLeft = apiBudget;
  const spend = (cost: number): boolean => {
    apiBudgetLeft -= cost;
    return apiBudgetLeft >= 0;
  };

  const visitedOrderSigs = new Set<string>();
  let outerSteps = 0;

  const applyRaiseLower = async (
    id: string,
    direction: "raise" | "lower",
  ): Promise<boolean> => {
    if (!spend(1)) return false;
    if (direction === "raise") {
      await deps.raisePriority(id);
    } else {
      await deps.lowerPriority(id);
    }
    return true;
  };

  const reloadRows = async (): Promise<boolean> => {
    if (!spend(1)) return false;
    rows = await deps.getRows();
    return true;
  };

  while (outerSteps++ < maxOuterSteps) {
    deps.onRowsRefresh?.(rows);
    const cur = executionFlatIdOrderFromApi(rows);
    const curSig = cur.join(",");

    if (curSig === wantSig) return true;

    if (visitedOrderSigs.has(curSig)) {
      return fail(
        deps,
        "syncOrder: cycle detected (draft order may not match what the Keycloak API can produce). Revert and retry or adjust order.",
      );
    }
    visitedOrderSigs.add(curSig);

    if (flatExecutionOrderIdSetsDiffer(cur, wantExpanded)) {
      return fail(
        deps,
        "syncOrder: draft vs server execution ids mismatch",
      );
    }

    const i = findFirstFlatOrderMismatchIndex(cur, wantExpanded);
    const wantId = wantExpanded[i];
    if (!wantId) {
      return fail(deps, "syncOrder: empty target id");
    }

    const j = cur.indexOf(wantId);
    if (j < 0) {
      return fail(
        deps,
        "syncOrder: execution not found in current order",
      );
    }

    const sigBefore = curSig;

    try {
      if (j > i) {
        const cap = syncOrderRaiseLowerInnerCap(cur.length);
        for (
          let n = 0;
          n < cap && executionFlatIdOrderFromApi(rows).indexOf(wantId) > i;
          n++
        ) {
          const posBefore = executionFlatIdOrderFromApi(rows).indexOf(wantId);
          if (!(await applyRaiseLower(wantId, "raise"))) {
            return fail(deps, "syncOrder: API call budget exceeded.");
          }
          if (!(await reloadRows())) {
            return fail(deps, "syncOrder: API call budget exceeded.");
          }
          const posAfter = executionFlatIdOrderFromApi(rows).indexOf(wantId);
          if (posAfter >= posBefore) break;
        }
      } else if (j < i) {
        const cap = syncOrderRaiseLowerInnerCap(cur.length);
        for (
          let n = 0;
          n < cap && executionFlatIdOrderFromApi(rows).indexOf(wantId) < i;
          n++
        ) {
          const posBefore = executionFlatIdOrderFromApi(rows).indexOf(wantId);
          if (!(await applyRaiseLower(wantId, "lower"))) {
            return fail(deps, "syncOrder: API call budget exceeded.");
          }
          if (!(await reloadRows())) {
            return fail(deps, "syncOrder: API call budget exceeded.");
          }
          const posAfter = executionFlatIdOrderFromApi(rows).indexOf(wantId);
          if (posAfter <= posBefore) break;
        }
      }
    } catch (e: unknown) {
      deps.onError(e);
      return false;
    }

    const curAfter = executionFlatIdOrderFromApi(rows).join(",");

    if (curAfter === sigBefore) {
      const elForCtx = new ExecutionList(rows);
      const sibCtx = findSiblingContext(elForCtx.expandableList, wantId);
      const rowMeta = rows.find((r) => r.id === wantId);
      const label = rowMeta?.displayName ?? wantId;
      deps.onError(
        new Error(
          formatSyncOrderNoProgressMessage({
            label,
            wantId,
            wantFlatIndex: i,
            currentFlatIndex: j,
            siblingContext: sibCtx,
          }),
        ),
      );
      return false;
    }

    if (curAfter === curSig) {
      return fail(
        deps,
        "syncOrder: no progress this iteration (target order may be unreachable). Revert and reorder in smaller steps.",
      );
    }

    deps.onRowsRefresh?.(rows);
  }

  return fail(deps, "syncOrder: max steps exceeded");
}

// Test harness: mock `deps.getRows` / `raisePriority` / `lowerPriority` to mutate in-memory rows,
// pass `wantExpanded`, assert return value and `onError` / `onRowsRefresh` call counts.
