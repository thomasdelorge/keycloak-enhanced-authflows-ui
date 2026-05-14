/* Auth flow JSON export/import (admin console). */

import type AuthenticationExecutionInfoRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticationExecutionInfoRepresentation";
import type AuthenticationFlowRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticationFlowRepresentation";
import type AuthenticatorConfigRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";
import type KeycloakAdminClient from "@keycloak/keycloak-admin-client";
import {
  authFlowBundleToRealmDocument,
  isRealmAuthenticationFlowsDocument,
  realmDocumentToAuthFlowBundle,
} from "./auth-flow-realm-format";

export type AuthFlowBundleV1 = {
  realm: string;
  exportedAt: string;
  rootFlowAlias: string;
  /** Sub-flow-only export: direct parent alias on the realm (for reattach on import). */
  parentOfRootFlowAlias?: string;
  flows: AuthenticationFlowRepresentation[];
  executionsByFlowAlias: Record<string, AuthenticationExecutionInfoRepresentation[]>;
  authenticatorConfigsByConfigId: Record<string, AuthenticatorConfigRepresentation>;
};

/**
 * Parse uploaded JSON: Keycloak realm slice (`authenticationFlows`, `authenticatorConfig`).
 */
export function parseAuthFlowImportJson(data: unknown): AuthFlowBundleV1 {
  if (!data || typeof data !== "object") {
    throw new Error("Invalid file: expected a JSON object.");
  }
  if (!isRealmAuthenticationFlowsDocument(data)) {
    throw new Error(
      "Invalid file: expected a Keycloak realm document with a non-empty authenticationFlows array.",
    );
  }
  return realmDocumentToAuthFlowBundle(data as Record<string, unknown>);
}

/** All auth flow aliases on the realm: roots from `getFlows` + nested flows from executions (BFS). */
export async function collectAllRealmAuthenticationFlowAliases(
  adminClient: KeycloakAdminClient,
): Promise<Set<string>> {
  const out = new Set<string>();
  const queue: string[] = [];
  const enqueued = new Set<string>();

  const flows = await adminClient.authenticationManagement.getFlows();
  for (const f of flows) {
    const a = f.alias;
    if (!a) continue;
    out.add(a);
    if (!enqueued.has(a)) {
      enqueued.add(a);
      queue.push(a);
    }
  }

  for (let i = 0; i < queue.length; i++) {
    const flowAlias = queue[i]!;
    let execs: AuthenticationExecutionInfoRepresentation[];
    try {
      execs = await adminClient.authenticationManagement.getExecutions({
        flow: flowAlias,
      });
    } catch {
      continue;
    }
    for (const row of execs) {
      if (!row.authenticationFlow) continue;
      const sub = row.displayName?.trim();
      if (!sub) continue;
      out.add(sub);
      if (!enqueued.has(sub)) {
        enqueued.add(sub);
        queue.push(sub);
      }
    }
  }

  return out;
}

/** Internal bundle from Admin API (used before realm-shaped serialization). */
export async function collectAuthFlowBundleFromAdmin(
  adminClient: KeycloakAdminClient,
  realm: string,
  rootFlowAlias: string,
  opts?: { subFlowAliasOnly?: string },
): Promise<AuthFlowBundleV1> {
  const flowsLib = await adminClient.authenticationManagement.getFlows();
  const rootFlow = flowsLib.find((f) => f.alias === rootFlowAlias);
  if (!rootFlow?.alias) {
    throw new Error(`Flow not found: ${rootFlowAlias}`);
  }

  const flowsByAlias = new Map<string, AuthenticationFlowRepresentation>();
  const executionsByFlowAlias: Record<
    string,
    AuthenticationExecutionInfoRepresentation[]
  > = {};
  const authenticatorConfigsByConfigId: Record<
    string,
    AuthenticatorConfigRepresentation
  > = {};

  async function recordConfigsForExecutions(
    execs: AuthenticationExecutionInfoRepresentation[],
  ) {
    for (const row of execs) {
      const cfgId = row.authenticationConfig;
      if (!cfgId || authenticatorConfigsByConfigId[cfgId]) continue;
      try {
        authenticatorConfigsByConfigId[cfgId] =
          await adminClient.authenticationManagement.getConfig({ id: cfgId });
      } catch {
        /* ignore */
      }
    }
  }

  async function walk(flowAlias: string) {
    if (executionsByFlowAlias[flowAlias]) return;

    const executions =
      await adminClient.authenticationManagement.getExecutions({
        flow: flowAlias,
      });
    executionsByFlowAlias[flowAlias] = executions;
    await recordConfigsForExecutions(executions);

    const flowMeta = flowsLib.find((f) => f.alias === flowAlias);
    if (flowMeta) {
      flowsByAlias.set(flowAlias, flowMeta);
    } else {
      const anchor = executions.find(
        (r) => r.authenticationFlow && r.displayName === flowAlias,
      );
      flowsByAlias.set(flowAlias, {
        alias: flowAlias,
        description: anchor?.description ?? "",
        providerId: anchor?.providerId ?? "basic-flow",
        topLevel: false,
        builtIn: false,
      } as AuthenticationFlowRepresentation);
    }

    for (const row of executions) {
      if (row.authenticationFlow && row.displayName) {
        await walk(row.displayName);
      }
    }
  }

  const startAlias = opts?.subFlowAliasOnly ?? rootFlowAlias;
  await walk(startAlias);

  if (opts?.subFlowAliasOnly) {
    const sub = opts.subFlowAliasOnly;
    let parentOfRoot =
      (await findParentFlowAliasInRealmForSubflow(
        adminClient,
        sub,
        flowsLib,
      )) ?? undefined;
    if (!parentOfRoot && sub !== rootFlowAlias) {
      parentOfRoot = rootFlowAlias;
    }
    return {
      realm,
      exportedAt: new Date().toISOString(),
      rootFlowAlias: sub,
      parentOfRootFlowAlias: parentOfRoot,
      flows: [...flowsByAlias.values()],
      executionsByFlowAlias,
      authenticatorConfigsByConfigId,
    };
  }

  return {
    realm,
    exportedAt: new Date().toISOString(),
    rootFlowAlias,
    flows: [...flowsByAlias.values()],
    executionsByFlowAlias,
    authenticatorConfigsByConfigId,
  };
}

/**
 * Export selected flow tree as a Keycloak-realm-compatible document
 * (`authenticationFlows` + `authenticatorConfig`), plus realm / rootFlowAlias metadata.
 */
export async function collectFlowExport(
  adminClient: KeycloakAdminClient,
  realm: string,
  rootFlowAlias: string,
  opts?: { subFlowAliasOnly?: string },
): Promise<Record<string, unknown>> {
  const bundle = await collectAuthFlowBundleFromAdmin(
    adminClient,
    realm,
    rootFlowAlias,
    opts,
  );
  return authFlowBundleToRealmDocument(bundle);
}

export function downloadJson(filename: string, obj: unknown) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Flow aliases present in the bundle (even if `flows` is incomplete). */
export function allFlowAliasesInBundle(bundle: AuthFlowBundleV1): string[] {
  const set = new Set<string>();
  for (const f of bundle.flows) {
    if (f.alias) set.add(f.alias);
  }
  for (const k of Object.keys(bundle.executionsByFlowAlias)) {
    if (k) set.add(k);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

export function listFlowAliasesFromExport(bundle: AuthFlowBundleV1): string[] {
  return allFlowAliasesInBundle(bundle);
}

/**
 * For realm-shaped bundles: flow aliases to offer as import choices (realm roots only).
 * Sub-flows in the file are imported automatically with the selected root(s).
 */
export function listRealmExportRootFlowAliasesForUi(
  bundle: AuthFlowBundleV1,
): string[] {
  const marked = bundle.flows
    .filter((f) => f.alias && f.topLevel)
    .map((f) => f.alias!);
  if (marked.length > 0) {
    return [...new Set(marked)].sort((a, b) => a.localeCompare(b));
  }
  const all = allFlowAliasesInBundle(bundle);
  const referencedAsSub = new Set<string>();
  for (const rows of Object.values(bundle.executionsByFlowAlias)) {
    for (const row of rows) {
      if (row.authenticationFlow && row.displayName) {
        referencedAsSub.add(row.displayName);
      }
    }
  }
  const structuralRoots = all.filter((a) => !referencedAsSub.has(a));
  if (structuralRoots.length > 0) {
    return structuralRoots.sort((a, b) => a.localeCompare(b));
  }
  return all;
}

/** Expand chosen roots to every descendant flow in the bundle (for `applyAuthFlowImport`). */
export function expandRootImportSelection(
  bundle: AuthFlowBundleV1,
  selectedRoots: Set<string>,
): Set<string> {
  const out = new Set<string>();
  for (const r of selectedRoots) {
    out.add(r);
    for (const d of getDescendantAliasesInBundle(bundle, r)) {
      out.add(d);
    }
  }
  return out;
}

/** Head execution row for a sub-flow (displayName = alias)  description / providerId. */
export function inferSubFlowAnchorFromBundle(
  bundle: AuthFlowBundleV1,
  alias: string,
): { description: string; providerId: string } {
  for (const rows of Object.values(bundle.executionsByFlowAlias)) {
    for (const row of rows) {
      if (row.authenticationFlow && row.displayName === alias) {
        return {
          description: row.description || "",
          providerId: (row.providerId as string | undefined) || "basic-flow",
        };
      }
    }
  }
  return { description: "", providerId: "basic-flow" };
}

export function getFlowMetaForImport(
  bundle: AuthFlowBundleV1,
  alias: string,
): AuthenticationFlowRepresentation {
  const fromFlows = bundle.flows.find((f) => f.alias === alias);
  if (fromFlows) return { ...fromFlows };
  const anchor = inferSubFlowAnchorFromBundle(bundle, alias);
  return {
    alias,
    description: anchor.description,
    providerId: anchor.providerId,
    topLevel: false,
    builtIn: false,
  } as AuthenticationFlowRepresentation;
}

/** If bundle is an orphan sub-flow on the realm, return error text; else null. */
export function getSubflowOnlyImportBlocker(
  bundle: AuthFlowBundleV1,
): string | null {
  const inBundle = allFlowAliasesInBundle(bundle);
  if (
    inBundle.length === 1 &&
    inBundle[0] === bundle.rootFlowAlias &&
    getFlowMetaForImport(bundle, bundle.rootFlowAlias).topLevel === false &&
    !bundle.parentOfRootFlowAlias
  ) {
    return `Standalone sub-flow "${bundle.rootFlowAlias}": no parent flow on this realm references it. Import or create the parent first, or re-export from the parent flow page (Authentication -> flows).`;
  }
  return null;
}

/** Parent of `childAlias` in the bundle, or declared realm parent for sub-flow-only export. */
export function findParentFlowAliasInBundle(
  bundle: AuthFlowBundleV1,
  childAlias: string,
): string | null {
  for (const [flowAlias, rows] of Object.entries(bundle.executionsByFlowAlias)) {
    for (const row of rows) {
      if (row.authenticationFlow && row.displayName === childAlias) {
        return flowAlias;
      }
    }
  }
  if (
    childAlias === bundle.rootFlowAlias &&
    bundle.parentOfRootFlowAlias &&
    bundle.parentOfRootFlowAlias !== childAlias
  ) {
    return bundle.parentOfRootFlowAlias;
  }
  return null;
}

/** Ancestors from root toward direct parent (top-down tree order). */
export function getAncestorAliasesInBundle(
  bundle: AuthFlowBundleV1,
  alias: string,
): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  let cur: string | null = alias;
  while (true) {
    const par = findParentFlowAliasInBundle(bundle, cur!);
    if (!par || seen.has(par)) break;
    seen.add(par);
    chain.unshift(par);
    cur = par;
  }
  if (
    alias === bundle.rootFlowAlias &&
    bundle.parentOfRootFlowAlias &&
    !seen.has(bundle.parentOfRootFlowAlias)
  ) {
    chain.unshift(bundle.parentOfRootFlowAlias);
  }
  return chain;
}

/** Descendants in the bundle where `alias` is a strict ancestor. */
export function getDescendantAliasesInBundle(
  bundle: AuthFlowBundleV1,
  alias: string,
): string[] {
  const all = allFlowAliasesInBundle(bundle);
  const desc: string[] = [];
  for (const other of all) {
    if (other === alias) continue;
    const anc = getAncestorAliasesInBundle(bundle, other);
    if (anc.includes(alias)) desc.push(other);
  }
  return desc;
}

/** Import preview labels: top-level steps only (`level === 0`), not nested sub-flow rows. */
export function listExecutionStepLabelsForFlow(
  bundle: AuthFlowBundleV1,
  flowAlias: string,
): string[] {
  const rows = bundle.executionsByFlowAlias[flowAlias];
  if (!rows?.length) return [];

  return rows
    .filter((row) => {
      const lev = row.level ?? 0;
      if (lev !== 0) return false;
      if (row.authenticationFlow) return false;
      return true;
    })
    .map((row) => {
      const authenticator = (row as { authenticator?: string }).authenticator;
      return (
        row.displayName?.trim() ||
        authenticator?.trim() ||
        row.providerId?.trim() ||
        row.alias?.trim() ||
        "?"
      );
    });
}

/** null if valid; else error when parent missing from realm and selection. */
export function validateImportSelectionHasAncestors(
  bundle: AuthFlowBundleV1,
  selected: Set<string>,
  existingRealmAliases: Set<string>,
): string | null {
  for (const a of selected) {
    const p = findParentFlowAliasInBundle(bundle, a);
    if (p && !selected.has(p) && !existingRealmAliases.has(p)) {
      return `Flow "${a}" requires parent "${p}" to exist on this realm or be included in the import.`;
    }
  }
  return null;
}

/** Scan realm flows to find which parent references `subAlias`. `flowsLib` skips extra getFlows. */
export async function findParentFlowAliasInRealmForSubflow(
  adminClient: KeycloakAdminClient,
  subAlias: string,
  flowsLibParam?: AuthenticationFlowRepresentation[],
): Promise<string | null> {
  const flowsLib =
    flowsLibParam ?? (await adminClient.authenticationManagement.getFlows());
  for (const f of flowsLib) {
    const al = f.alias;
    if (!al) continue;
    try {
      const ex = await adminClient.authenticationManagement.getExecutions({
        flow: al,
      });
      for (const row of ex) {
        if (row.authenticationFlow && row.displayName === subAlias) {
          return al;
        }
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** Fill `parentOfRootFlowAlias` when detectable on realm (e.g. lone sub-flow bundle). */
export async function enrichAuthFlowBundle(
  adminClient: KeycloakAdminClient,
  bundle: AuthFlowBundleV1,
): Promise<AuthFlowBundleV1> {
  const aliases = allFlowAliasesInBundle(bundle);
  if (
    !bundle.parentOfRootFlowAlias &&
    aliases.length === 1 &&
    aliases[0] === bundle.rootFlowAlias
  ) {
    const meta = getFlowMetaForImport(bundle, bundle.rootFlowAlias);
    if (meta.topLevel === false) {
      const scanned = await findParentFlowAliasInRealmForSubflow(
        adminClient,
        bundle.rootFlowAlias,
      );
      if (scanned) {
        return { ...bundle, parentOfRootFlowAlias: scanned };
      }
    }
  }
  return bundle;
}
