/* Apply selective bundle JSON via Admin API. */

import type KeycloakAdminClient from "@keycloak/keycloak-admin-client";
import type AuthenticatorConfigRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";
import type { ExpandableExecution } from "./execution-model";
import { ExecutionList } from "./execution-model";
import type { AuthFlowBundleV1 } from "./auth-flow-io";
import {
  allFlowAliasesInBundle,
  enrichAuthFlowBundle,
  collectAllRealmAuthenticationFlowAliases,
  getDescendantAliasesInBundle,
  getFlowMetaForImport,
  getSubflowOnlyImportBlocker,
  inferSubFlowAnchorFromBundle,
  findParentFlowAliasInBundle,
  validateImportSelectionHasAncestors,
} from "./auth-flow-io";
import { syncFlowExecutionOrderOnServer } from "./auth-flow-order-sync";
import { orderIdsFromTreeExpanded } from "./flow-sibling-nav";

export type ImportApplyOptions = {
  selectedFlowAliases: Set<string>;
  aliasPrefix: string;
  onConflict: "skip" | "suffix";
  /** Target alias per source alias (overrides prefix/suffix rules). */
  aliasTargetOverrides?: Map<string, string>;
  /** Override bundle `parentOfRootFlowAlias` to attach root under this realm flow. */
  attachParentRealmAliasOverride?: string;
  /** True when opened from flow detail page  allows attach without JSON parent when one realm parent applies. */
  attachTargetFromFlowDetails?: boolean;
  /**
   * When set, every imported graph root from the file is created with addFlowToFlow under this
   * existing realm flow (instead of createFlow top-level). Used from the realm list or flow page.
   */
  createRootsUnderRealmParent?: string;
  /** Suffix when prefixed alias exists (`suffix` mode). Default `_new` if empty. */
  conflictSuffix?: string;
};

function mapExportTreeToImportedExecutionIds(
  oldRoots: ExpandableExecution[],
  newRoots: ExpandableExecution[],
  aliasMap: Map<string, string>,
): Map<string, string> | null {
  const m = new Map<string, string>();
  if (oldRoots.length !== newRoots.length) return null;
  for (let i = 0; i < oldRoots.length; i++) {
    if (!pairWalk(oldRoots[i]!, newRoots[i]!, aliasMap, m)) return null;
  }
  return m;
}

function pairWalk(
  o: ExpandableExecution,
  n: ExpandableExecution,
  aliasMap: Map<string, string>,
  m: Map<string, string>,
): boolean {
  const oFlow = !!o.authenticationFlow;
  const nFlow = !!n.authenticationFlow;
  if (oFlow !== nFlow) return false;
  if (oFlow && nFlow) {
    const expectNew = o.displayName ? aliasMap.get(o.displayName) : undefined;
    if (expectNew !== n.displayName) return false;
    if (o.id && n.id) m.set(o.id, n.id);
    const oc = o.executionList ?? [];
    const nc = n.executionList ?? [];
    if (oc.length !== nc.length) return false;
    for (let j = 0; j < oc.length; j++) {
      if (!pairWalk(oc[j]!, nc[j]!, aliasMap, m)) return false;
    }
    return true;
  }
  if ((o.providerId ?? "") !== (n.providerId ?? "")) return false;
  if (o.id && n.id) m.set(o.id, n.id);
  return true;
}

export function importRootAliasesFromMap(
  bundle: AuthFlowBundleV1,
  aliasMap: Map<string, string>,
  existingRealmAliases: Set<string>,
): string[] {
  const roots = [...aliasMap.keys()].filter((alias) => {
    const par = findParentFlowAliasInBundle(bundle, alias);
    if (!par) return true;
    if (aliasMap.has(par)) return false;
    if (existingRealmAliases.has(par)) return false;
    return true;
  });
  roots.sort((a, b) => a.localeCompare(b));
  return roots;
}

function stripFlowForCreate(
  flow: AuthFlowBundleV1["flows"][0],
): AuthFlowBundleV1["flows"][0] {
  const { id: _id, ...rest } = flow;
  return { ...rest };
}

export function buildAliasMap(
  bundle: AuthFlowBundleV1,
  existingAliases: Set<string>,
  opts: ImportApplyOptions,
): Map<string, string> {
  const map = new Map<string, string>();
  const taken = new Set(existingAliases);
  const overrides = opts.aliasTargetOverrides;

  for (const alias of allFlowAliasesInBundle(bundle)) {
    if (!opts.selectedFlowAliases.has(alias)) continue;

    const manual = overrides?.get(alias)?.trim();
    if (manual) {
      if (taken.has(manual)) continue;
      map.set(alias, manual);
      taken.add(manual);
      continue;
    }

    let candidate = `${opts.aliasPrefix}${alias}`;
    if (opts.onConflict === "suffix") {
      const sep = opts.conflictSuffix?.trim() || "_new";
      let n = 0;
      let next = candidate;
      while (taken.has(next)) {
        n += 1;
        next = n === 1 ? `${candidate}${sep}` : `${candidate}${sep}_${n}`;
      }
      candidate = next;
    } else if (taken.has(candidate)) {
      continue;
    }
    map.set(alias, candidate);
    taken.add(candidate);
  }

  if (overrides?.size) {
    for (const manualRoot of overrides.keys()) {
      if (!opts.selectedFlowAliases.has(manualRoot)) continue;
      const manualVal = overrides.get(manualRoot)?.trim();
      if (!manualVal) continue;
      const base = map.get(manualRoot);
      if (!base) continue;
      for (const d of getDescendantAliasesInBundle(bundle, manualRoot)) {
        if (!opts.selectedFlowAliases.has(d)) continue;
        if (overrides.get(d)?.trim()) continue;
        let cand = `${base}-${d}`.slice(0, 220);
        let k = 0;
        while (taken.has(cand)) {
          k += 1;
          cand = `${base}-${d}-${k}`.slice(0, 220);
        }
        const prev = map.get(d);
        if (prev) taken.delete(prev);
        map.set(d, cand);
        taken.add(cand);
      }
    }
  }

  return map;
}

/**
 * For each authenticator config referenced under imported flows, assign a new realm-unique
 * alias derived from the target flow alias (avoids collisions when flows are prefixed/renamed).
 */
export function buildImportedAuthenticatorConfigAliases(
  bundle: AuthFlowBundleV1,
  aliasMap: Map<string, string>,
): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();

  const alloc = (newFlowAlias: string, src: AuthenticatorConfigRepresentation) => {
    const slug = (src.alias || "config").replace(/[^a-zA-Z0-9-_.]/g, "-");
    const root = `${newFlowAlias}-${slug}`.slice(0, 220);
    let candidate = root;
    let n = 0;
    while (taken.has(candidate)) {
      n += 1;
      candidate = `${root}-${n}`.slice(0, 220);
    }
    taken.add(candidate);
    return candidate;
  };

  for (const [oldFlow, newFlow] of aliasMap) {
    const rows = bundle.executionsByFlowAlias[oldFlow];
    if (!rows?.length) continue;
    for (const row of rows) {
      const cfgId = row.authenticationConfig;
      if (!cfgId || out.has(cfgId)) continue;
      const src = bundle.authenticatorConfigsByConfigId[cfgId];
      if (!src) continue;
      out.set(cfgId, alloc(newFlow, src));
    }
  }
  return out;
}

async function replicateExpandable(
  adminClient: KeycloakAdminClient,
  bundle: AuthFlowBundleV1,
  nodes: ExpandableExecution[],
  parentFlowAliasNew: string,
  aliasMap: Map<string, string>,
) {
  for (const node of nodes) {
    if (node.authenticationFlow && node.displayName) {
      const oldChild = node.displayName;
      const newChild = aliasMap.get(oldChild);
      if (!newChild) continue;
      const provider =
        node.providerId ||
        inferSubFlowAnchorFromBundle(bundle, oldChild).providerId;
      await adminClient.authenticationManagement.addFlowToFlow({
        flow: parentFlowAliasNew,
        alias: newChild,
        description: node.description || "",
        provider,
        type: "basic-flow",
      });
      const childRows = bundle.executionsByFlowAlias[oldChild];
      if (childRows?.length && node.executionList?.length) {
        const childList = new ExecutionList(childRows);
        await replicateExpandable(
          adminClient,
          bundle,
          childList.expandableList,
          newChild,
          aliasMap,
        );
      }
    } else {
      await adminClient.authenticationManagement.addExecutionToFlow({
        flow: parentFlowAliasNew,
        provider: node.providerId!,
      });
    }
  }
}

async function syncRequirementsAndConfigs(
  adminClient: KeycloakAdminClient,
  flowAlias: string,
  oldFlat: AuthFlowBundleV1["executionsByFlowAlias"][string],
  bundle: AuthFlowBundleV1,
  configIdToNewAlias?: Map<string, string>,
) {
  const current = await adminClient.authenticationManagement.getExecutions({
    flow: flowAlias,
  });
  const oldList = new ExecutionList(oldFlat);
  const newList = new ExecutionList(current);
  const oldOrdered = oldList.order();
  const newOrdered = newList.order();
  const minLen = Math.min(oldOrdered.length, newOrdered.length);
  for (let i = 0; i < minLen; i++) {
    const o = oldOrdered[i];
    const n = newOrdered[i];
    if (!o || !n) continue;
    if (o.requirement !== n.requirement) {
      const { executionList: _e, isCollapsed: _i, ...patch } = n;
      await adminClient.authenticationManagement.updateExecution(
        { flow: flowAlias },
        { ...patch, requirement: o.requirement },
      );
    }
    const oldCfg = o.authenticationConfig;
    if (oldCfg && bundle.authenticatorConfigsByConfigId[oldCfg]) {
      const src = bundle.authenticatorConfigsByConfigId[oldCfg];
      const alias =
        configIdToNewAlias?.get(oldCfg) ?? src.alias ?? "imported-config";
      try {
        if (n.authenticationConfig) {
          await adminClient.authenticationManagement.updateConfig({
            id: n.authenticationConfig,
            alias,
            config: src.config || {},
          });
        } else {
          await adminClient.authenticationManagement.createConfig({
            id: n.id!,
            alias,
            config: src.config || {},
          });
        }
      } catch {
        /* ignore */
      }
    }
  }
}

export async function applyAuthFlowImport(
  adminClient: KeycloakAdminClient,
  bundle: AuthFlowBundleV1,
  opts: ImportApplyOptions,
): Promise<{
  createdAliases: string[];
  skipped: string[];
  orderWarnings: string[];
}> {
  const existing = await collectAllRealmAuthenticationFlowAliases(adminClient);

  let bundleToUse = await enrichAuthFlowBundle(adminClient, bundle);
  const subflowBlocker = getSubflowOnlyImportBlocker(bundleToUse);
  if (subflowBlocker) {
    throw new Error(subflowBlocker);
  }

  const override = opts.attachParentRealmAliasOverride?.trim();
  const createUnder =
    opts.createRootsUnderRealmParent?.trim() ||
    (opts.attachTargetFromFlowDetails && override) ||
    undefined;

  if (createUnder && !existing.has(createUnder)) {
    throw new Error(
      `Parent flow "${createUnder}" not found on this realm.`,
    );
  }

  if (override) {
    if (!existing.has(override)) {
      throw new Error(
        `Parent flow "${override}" not found on this realm.`,
      );
    }
    if (bundleToUse.parentOfRootFlowAlias) {
      bundleToUse = {
        ...bundleToUse,
        parentOfRootFlowAlias: override,
      };
    }
  }

  const aliasMap = buildAliasMap(bundleToUse, existing, opts);
  const importConfigAliases = buildImportedAuthenticatorConfigAliases(
    bundleToUse,
    aliasMap,
  );

  const ancestorsErr = validateImportSelectionHasAncestors(
    bundleToUse,
    opts.selectedFlowAliases,
    existing,
  );
  if (ancestorsErr) {
    throw new Error(ancestorsErr);
  }

  for (const alias of aliasMap.keys()) {
    const par = findParentFlowAliasInBundle(bundleToUse, alias);
    if (par && !aliasMap.has(par) && !existing.has(par)) {
      throw new Error(
        `Flow "${alias}": parent "${par}" is missing on this realm and not in the import. Re-export from the parent flow or import the parent first.`,
      );
    }
  }

  const created: string[] = [];
  const skipped: string[] = [];
  const orderWarnings: string[] = [];

  const roots = importRootAliasesFromMap(bundleToUse, aliasMap, existing);
  const attachOnly = [...aliasMap.keys()].filter((alias) => {
    const par = findParentFlowAliasInBundle(bundleToUse, alias);
    return !!(par && !aliasMap.has(par) && existing.has(par));
  });

  let singleRealmNaturalParent: string | null = null;
  let attachFlowRedirect: string | undefined;
  if (
    override &&
    opts.attachTargetFromFlowDetails &&
    !bundle.parentOfRootFlowAlias &&
    attachOnly.length > 0
  ) {
    const parents = [
      ...new Set(
        attachOnly
          .map((c) => findParentFlowAliasInBundle(bundleToUse, c))
          .filter((p): p is string => !!p),
      ),
    ].filter((p) => !opts.selectedFlowAliases.has(p) && existing.has(p));
    if (parents.length !== 1) {
      throw new Error(
        parents.length === 0
          ? "Cannot attach: parent from file is not on this realm or selection is not a single coherent branch. Select required flows or use a sub-flow export."
          : "Multiple realm parents for this selection: import one branch under the same parent, or use a sub-flow export.",
      );
    }
    singleRealmNaturalParent = parents[0]!;
    attachFlowRedirect = override;
  }

  if (roots.length === 0 && attachOnly.length === 0) {
    for (const a of opts.selectedFlowAliases) {
      if (!aliasMap.has(a)) skipped.push(a);
    }
    return { createdAliases: [], skipped, orderWarnings };
  }

  for (const rootOld of roots) {
    const rootNew = aliasMap.get(rootOld);
    if (!rootNew) {
      skipped.push(rootOld);
      continue;
    }

    const rootMeta = getFlowMetaForImport(bundleToUse, rootOld);

    if (existing.has(rootNew) && opts.onConflict === "skip") {
      skipped.push(rootNew);
      continue;
    }

    if (createUnder) {
      await adminClient.authenticationManagement.addFlowToFlow({
        flow: createUnder,
        alias: rootNew,
        description: rootMeta.description ?? "",
        provider: rootMeta.providerId || "basic-flow",
        type: "basic-flow",
      });
    } else {
      await adminClient.authenticationManagement.createFlow({
        ...stripFlowForCreate(rootMeta),
        alias: rootNew,
        topLevel: true,
      });
    }
    created.push(rootNew);
    existing.add(rootNew);

    const rows = bundleToUse.executionsByFlowAlias[rootOld];
    if (rows?.length) {
      const el = new ExecutionList(rows);
      await replicateExpandable(
        adminClient,
        bundleToUse,
        el.expandableList,
        rootNew,
        aliasMap,
      );
    }
  }

  for (const childOld of attachOnly) {
    let par = findParentFlowAliasInBundle(bundleToUse, childOld);
    const childNew = aliasMap.get(childOld);
    if (!par || !childNew) {
      skipped.push(childOld);
      continue;
    }
    if (
      attachFlowRedirect &&
      singleRealmNaturalParent &&
      par === singleRealmNaturalParent
    ) {
      par = attachFlowRedirect;
    }
    if (existing.has(childNew) && opts.onConflict === "skip") {
      skipped.push(childNew);
      continue;
    }

    const meta = getFlowMetaForImport(bundleToUse, childOld);
    const provider =
      inferSubFlowAnchorFromBundle(bundleToUse, childOld).providerId ||
      meta.providerId ||
      "basic-flow";

    await adminClient.authenticationManagement.addFlowToFlow({
      flow: par,
      alias: childNew,
      description: meta.description ?? "",
      provider,
      type: "basic-flow",
    });
    created.push(childNew);
    existing.add(childNew);

    const rows = bundleToUse.executionsByFlowAlias[childOld];
    if (rows?.length) {
      const el = new ExecutionList(rows);
      await replicateExpandable(
        adminClient,
        bundleToUse,
        el.expandableList,
        childNew,
        aliasMap,
      );
    }
  }

  for (const [oldA, newA] of aliasMap) {
    const subRows = bundleToUse.executionsByFlowAlias[oldA];
    if (subRows?.length) {
      await syncRequirementsAndConfigs(
        adminClient,
        newA,
        subRows,
        bundleToUse,
        importConfigAliases,
      );
    }
  }

  for (const [oldA, newA] of aliasMap) {
    const subRows = bundleToUse.executionsByFlowAlias[oldA];
    if (!subRows?.length) continue;

    let fresh;
    try {
      fresh = await adminClient.authenticationManagement.getExecutions({
        flow: newA,
      });
    } catch {
      orderWarnings.push(
        `${newA}: flow missing on server (partial import or conflict); order not synced.`,
      );
      continue;
    }

    const oldEl = new ExecutionList(subRows);
    const newEl = new ExecutionList(fresh);
    const idMap = mapExportTreeToImportedExecutionIds(
      oldEl.expandableList,
      newEl.expandableList,
      aliasMap,
    );
    if (!idMap) {
      orderWarnings.push(
        `${newA}: cannot align export tree with server (structure or execution order differs).`,
      );
      continue;
    }
    const oldOrder = orderIdsFromTreeExpanded(oldEl.expandableList);
    const wantOrder = oldOrder
      .map((oid) => (oid ? idMap.get(oid) : undefined))
      .filter((x): x is string => !!x);
    if (wantOrder.length !== oldOrder.length) {
      orderWarnings.push(
        `${newA}: incomplete id mapping for order sync.`,
      );
      continue;
    }
    const r = await syncFlowExecutionOrderOnServer(adminClient, newA, wantOrder);
    if (!r.ok) {
      orderWarnings.push(`${newA}: order  ${r.message}`);
    }
  }

  return { createdAliases: created, skipped, orderWarnings };
}
