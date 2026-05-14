/* Sync flat execution order with server (raise/lower); mirrors FlowDetails.syncOrderToServer. */

import type KeycloakAdminClient from "@keycloak/keycloak-admin-client";
import { executionFlatIdOrderFromApi } from "./flow-sibling-nav";

const API_BUDGET_DEFAULT = 280;
const MAX_OUTER_DEFAULT = 120;

export async function syncFlowExecutionOrderOnServer(
  adminClient: KeycloakAdminClient,
  flowAlias: string,
  wantOrderIds: string[],
): Promise<{ ok: true } | { ok: false; message: string }> {
  const wantSig = wantOrderIds.join(",");
  let rows = await adminClient.authenticationManagement.getExecutions({
    flow: flowAlias,
  });
  if (executionFlatIdOrderFromApi(rows).join(",") === wantSig) {
    return { ok: true };
  }

  let apiBudget = API_BUDGET_DEFAULT;
  const spend = (cost: number): boolean => {
    apiBudget -= cost;
    return apiBudget >= 0;
  };

  const visitedOrderSigs = new Set<string>();
  let outerSteps = 0;

  const applyRaiseLower = async (
    id: string,
    direction: "raise" | "lower",
  ): Promise<boolean> => {
    if (!spend(1)) return false;
    if (direction === "raise") {
      await adminClient.authenticationManagement.raisePriorityExecution({
        id,
      });
    } else {
      await adminClient.authenticationManagement.lowerPriorityExecution({
        id,
      });
    }
    return true;
  };

  const reloadRows = async (): Promise<boolean> => {
    if (!spend(1)) return false;
    rows = await adminClient.authenticationManagement.getExecutions({
      flow: flowAlias,
    });
    return true;
  };

  while (outerSteps++ < MAX_OUTER_DEFAULT) {
    const cur = executionFlatIdOrderFromApi(rows);
    const curSig = cur.join(",");

    if (curSig === wantSig) return { ok: true };

    if (visitedOrderSigs.has(curSig)) {
      return {
        ok: false,
        message:
          "cycle or unreachable order (raise/lower stuck).",
      };
    }
    visitedOrderSigs.add(curSig);

    const curSet = new Set(cur);
    const wantSet = new Set(wantOrderIds);
    if (
      curSet.size !== wantSet.size ||
      [...curSet].some((id) => !wantSet.has(id))
    ) {
      return {
        ok: false,
        message: "execution id set differs from target (import vs server structure).",
      };
    }

    let i = 0;
    while (i < cur.length && i < wantOrderIds.length && cur[i] === wantOrderIds[i]) {
      i++;
    }
    const wantId = wantOrderIds[i];
    if (!wantId) {
      return { ok: false, message: "target order empty at index." };
    }

    const j = cur.indexOf(wantId);
    if (j < 0) {
      return { ok: false, message: "execution missing from current server order." };
    }

    const sigBefore = curSig;

    try {
      if (j > i) {
        const cap = Math.min(cur.length + 5, 40);
        for (
          let n = 0;
          n < cap && executionFlatIdOrderFromApi(rows).indexOf(wantId) > i;
          n++
        ) {
          const posBefore = executionFlatIdOrderFromApi(rows).indexOf(wantId);
          if (!(await applyRaiseLower(wantId, "raise"))) {
            return { ok: false, message: "API budget (raise)." };
          }
          if (!(await reloadRows())) {
            return { ok: false, message: "API budget (reload)." };
          }
          const posAfter = executionFlatIdOrderFromApi(rows).indexOf(wantId);
          if (posAfter >= posBefore) break;
        }
      } else if (j < i) {
        const cap = Math.min(cur.length + 5, 40);
        for (
          let n = 0;
          n < cap && executionFlatIdOrderFromApi(rows).indexOf(wantId) < i;
          n++
        ) {
          const posBefore = executionFlatIdOrderFromApi(rows).indexOf(wantId);
          if (!(await applyRaiseLower(wantId, "lower"))) {
            return { ok: false, message: "API budget (lower)." };
          }
          if (!(await reloadRows())) {
            return { ok: false, message: "API budget (reload)." };
          }
          const posAfter = executionFlatIdOrderFromApi(rows).indexOf(wantId);
          if (posAfter <= posBefore) break;
        }
      }
    } catch {
      return { ok: false, message: "raise/lower API error." };
    }

    const curAfter = executionFlatIdOrderFromApi(rows).join(",");

    if (curAfter === sigBefore) {
      return {
        ok: false,
        message:
          "Keycloak did not move the execution (often DISABLED or flow constraint).",
      };
    }

    if (curAfter === curSig) {
      return {
        ok: false,
        message: "no progress this iteration.",
      };
    }
  }

  return { ok: false, message: "max steps exceeded for order sync." };
}
