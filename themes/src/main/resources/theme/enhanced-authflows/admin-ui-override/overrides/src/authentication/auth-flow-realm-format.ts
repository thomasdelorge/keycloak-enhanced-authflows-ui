/* Realm JSON shape (authenticationFlows + authenticatorConfig) vs internal import bundle. */

import type AuthenticationExecutionInfoRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticationExecutionInfoRepresentation";
import type AuthenticationFlowRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticationFlowRepresentation";
import type AuthenticatorConfigRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";
import { ExecutionList } from "./execution-model";
/** Realm export uses singular `authenticatorConfig` for the array of configs. */
export type RealmAuthenticatorConfigEntry = {
  id: string;
  alias: string;
  config?: Record<string, unknown>;
};

/** One row inside `authenticationFlows[].authenticationExecutions` (realm export). */
export type RealmAuthenticationExecutionExport = {
  authenticator?: string;
  authenticatorConfig?: string;
  authenticatorFlow?: boolean;
  /** Keycloak typo, present on realm exports. */
  autheticatorFlow?: boolean;
  requirement?: string;
  priority?: number;
  userSetupAllowed?: boolean;
  flowAlias?: string;
};

export type RealmAuthenticationFlowExport = {
  id?: string;
  alias?: string;
  description?: string;
  providerId?: string;
  topLevel?: boolean;
  builtIn?: boolean;
  authenticationExecutions?: RealmAuthenticationExecutionExport[];
};

function isRecord(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}

function newSyntheticId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}

export function normalizeAuthenticatorConfigMap(
  raw: unknown,
): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v)) {
      const first = v[0];
      out[k] = first != null ? String(first) : "";
    } else if (v != null && typeof v !== "object") {
      out[k] = String(v);
    }
  }
  return out;
}

function getAuthenticatorConfigArray(
  d: Record<string, unknown>,
): RealmAuthenticatorConfigEntry[] {
  const raw = d.authenticatorConfig ?? d.authenticatorConfigs;
  if (!Array.isArray(raw)) return [];
  const out: RealmAuthenticatorConfigEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = item.id;
    const alias = item.alias;
    if (typeof id !== "string" || !id.trim()) continue;
    if (typeof alias !== "string") continue;
    out.push({
      id: id.trim(),
      alias: alias.trim(),
      config: isRecord(item.config) ? (item.config as Record<string, unknown>) : {},
    });
  }
  return out;
}

/** Resolve realm execution `authenticatorConfig` ref (alias or id) to config UUID. */
export function resolveAuthenticatorConfigId(
  ref: string | undefined,
  configs: RealmAuthenticatorConfigEntry[],
): string | undefined {
  if (!ref || !ref.trim()) return undefined;
  const t = ref.trim();
  const byId = configs.find((c) => c.id === t);
  if (byId) return byId.id;
  const byAlias = configs.filter((c) => c.alias === t);
  if (byAlias.length === 1) return byAlias[0]!.id;
  if (byAlias.length > 1) {
    return byAlias.sort((a, b) => a.id.localeCompare(b.id))[0]!.id;
  }
  return undefined;
}

function configsToById(
  entries: RealmAuthenticatorConfigEntry[],
): Record<string, AuthenticatorConfigRepresentation> {
  const out: Record<string, AuthenticatorConfigRepresentation> = {};
  for (const e of entries) {
    out[e.id] = {
      id: e.id,
      alias: e.alias,
      config: normalizeAuthenticatorConfigMap(e.config),
    };
  }
  return out;
}

function parseRealmFlows(raw: unknown): RealmAuthenticationFlowExport[] {
  if (!Array.isArray(raw)) return [];
  const out: RealmAuthenticationFlowExport[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const alias = item.alias;
    if (typeof alias !== "string" || !alias.trim()) continue;
    const exRaw = item.authenticationExecutions;
    const authenticationExecutions = Array.isArray(exRaw)
      ? (exRaw.filter(isRecord) as RealmAuthenticationExecutionExport[])
      : [];
    out.push({
      id: typeof item.id === "string" ? item.id : undefined,
      alias: alias.trim(),
      description: typeof item.description === "string" ? item.description : "",
      providerId:
        typeof item.providerId === "string" ? item.providerId : "basic-flow",
      topLevel: !!item.topLevel,
      builtIn: !!item.builtIn,
      authenticationExecutions,
    });
  }
  return out;
}

function realmExecutionsToFlatRows(
  flowAlias: string,
  executions: RealmAuthenticationExecutionExport[],
  flowsByAlias: Map<string, RealmAuthenticationFlowExport>,
  configEntries: RealmAuthenticatorConfigEntry[],
  baseLevel: number,
  visitedAliases: Set<string>,
): AuthenticationExecutionInfoRepresentation[] {
  if (visitedAliases.has(flowAlias)) {
    throw new Error(`Cycle or duplicate processing for flow "${flowAlias}".`);
  }
  visitedAliases.add(flowAlias);

  const out: AuthenticationExecutionInfoRepresentation[] = [];
  let runningIndex = 0;

  for (const ex of executions) {
    const isSub =
      !!(ex.authenticatorFlow ?? ex.autheticatorFlow) || !!ex.flowAlias?.trim();
    const requirement = (ex.requirement as string | undefined) ?? "DISABLED";
    const priority =
      typeof ex.priority === "number" && !Number.isNaN(ex.priority)
        ? ex.priority
        : 0;
    const userSetupAllowed = !!ex.userSetupAllowed;

    if (isSub) {
      const sub = ex.flowAlias?.trim();
      if (!sub) {
        throw new Error(
          `Flow "${flowAlias}": sub-flow execution is missing flowAlias.`,
        );
      }
      const childMeta = flowsByAlias.get(sub);
      if (!childMeta) {
        throw new Error(
          `Flow "${flowAlias}" references sub-flow "${sub}" but that flow is missing from authenticationFlows.`,
        );
      }
      const header: AuthenticationExecutionInfoRepresentation = {
        id: newSyntheticId(),
        requirement,
        displayName: sub,
        description: childMeta.description ?? "",
        requirementChoices: [
          "REQUIRED",
          "ALTERNATIVE",
          "DISABLED",
          "CONDITIONAL",
        ],
        configurable: false,
        providerId: childMeta.providerId || "basic-flow",
        authenticationFlow: true,
        flowId: childMeta.id,
        level: baseLevel,
        index: runningIndex++,
        priority,
        userSetupAllowed,
      } as AuthenticationExecutionInfoRepresentation;
      out.push(header);

      const nested = childMeta.authenticationExecutions ?? [];
      out.push(
        ...realmExecutionsToFlatRows(
          sub,
          nested,
          flowsByAlias,
          configEntries,
          baseLevel + 1,
          visitedAliases,
        ),
      );
    } else {
      const authenticator = ex.authenticator?.trim() || "";
      if (!authenticator) {
        throw new Error(
          `Flow "${flowAlias}": execution is missing authenticator (non sub-flow row).`,
        );
      }
      const cfgRef = ex.authenticatorConfig?.trim();
      const cfgId = resolveAuthenticatorConfigId(cfgRef, configEntries);
      const row: AuthenticationExecutionInfoRepresentation = {
        id: newSyntheticId(),
        requirement,
        displayName: authenticator,
        requirementChoices: [
          "REQUIRED",
          "ALTERNATIVE",
          "DISABLED",
          "CONDITIONAL",
        ],
        configurable: !!cfgRef,
        providerId: authenticator,
        authenticationFlow: false,
        level: baseLevel,
        index: runningIndex++,
        priority,
        userSetupAllowed,
      } as AuthenticationExecutionInfoRepresentation;
      if (cfgId) {
        (row as { authenticationConfig?: string }).authenticationConfig = cfgId;
      }
      out.push(row);
    }
  }

  visitedAliases.delete(flowAlias);
  return out;
}

function inferRootFlowAlias(
  flows: RealmAuthenticationFlowExport[],
  explicit?: string,
): string {
  if (explicit?.trim()) return explicit.trim();
  const byAlias = new Map(flows.map((f) => [f.alias!, f]));
  const referenced = new Set<string>();
  for (const f of flows) {
    for (const ex of f.authenticationExecutions ?? []) {
      const sub = ex.flowAlias?.trim();
      if (sub) referenced.add(sub);
    }
  }
  const candidates = flows
    .map((f) => f.alias!)
    .filter((a) => !referenced.has(a));
  if (candidates.length === 1) return candidates[0]!;
  const top = flows.filter((f) => f.topLevel && f.alias).map((f) => f.alias!);
  const topRoots = top.filter((a) => !referenced.has(a));
  if (topRoots.length === 1) return topRoots[0]!;
  if (candidates.length > 0) return [...candidates].sort((a, b) => a.localeCompare(b))[0]!;
  if (top.length > 0) return [...top].sort((a, b) => a.localeCompare(b))[0]!;
  const all = [...byAlias.keys()].sort((a, b) => a.localeCompare(b));
  return all[0] ?? "imported";
}

/**
 * True when the JSON looks like a Keycloak realm slice (or full realm) carrying auth flows.
 */
export function isRealmAuthenticationFlowsDocument(data: unknown): boolean {
  if (!isRecord(data)) return false;
  const flows = data.authenticationFlows;
  if (!Array.isArray(flows) || flows.length === 0) return false;
  if (!isRecord(flows[0])) return false;
  return typeof (flows[0] as Record<string, unknown>).alias === "string";
}

/** Internal bundle shape (same fields as `AuthFlowBundleV1` in auth-flow-io). */
export type AuthFlowBundleShape = {
  realm: string;
  exportedAt: string;
  rootFlowAlias: string;
  parentOfRootFlowAlias?: string;
  flows: AuthenticationFlowRepresentation[];
  executionsByFlowAlias: Record<
    string,
    AuthenticationExecutionInfoRepresentation[]
  >;
  authenticatorConfigsByConfigId: Record<
    string,
    AuthenticatorConfigRepresentation
  >;
};

/** Convert realm-shaped `authenticationFlows` (+ optional configs) into the internal bundle. */
export function realmDocumentToAuthFlowBundle(
  data: Record<string, unknown>,
): AuthFlowBundleShape {
  const realmName =
    typeof data.realm === "string" && data.realm.trim()
      ? data.realm.trim()
      : "unknown-realm";
  const exportedAt =
    typeof data.exportedAt === "string" && data.exportedAt.trim()
      ? data.exportedAt.trim()
      : new Date().toISOString();
  const parentOfRoot =
    typeof data.parentOfRootFlowAlias === "string" &&
    data.parentOfRootFlowAlias.trim()
      ? data.parentOfRootFlowAlias.trim()
      : undefined;
  const explicitRoot =
    typeof data.rootFlowAlias === "string" && data.rootFlowAlias.trim()
      ? data.rootFlowAlias.trim()
      : undefined;

  const realmFlows = parseRealmFlows(data.authenticationFlows);
  if (realmFlows.length === 0) {
    throw new Error("authenticationFlows is missing or has no valid flows.");
  }

  const flowsByAlias = new Map<string, RealmAuthenticationFlowExport>();
  for (const f of realmFlows) {
    const a = f.alias!;
    if (flowsByAlias.has(a)) {
      throw new Error(`Duplicate flow alias in import: "${a}".`);
    }
    flowsByAlias.set(a, f);
  }

  const configEntries = getAuthenticatorConfigArray(data);
  const authenticatorConfigsByConfigId = configsToById(configEntries);

  const rootFlowAlias = inferRootFlowAlias(realmFlows, explicitRoot);
  if (!flowsByAlias.has(rootFlowAlias)) {
    throw new Error(
      `rootFlowAlias "${rootFlowAlias}" is not present in authenticationFlows.`,
    );
  }

  const executionsByFlowAlias: Record<
    string,
    AuthenticationExecutionInfoRepresentation[]
  > = {};
  for (const f of realmFlows) {
    const alias = f.alias!;
    const visited = new Set<string>();
    executionsByFlowAlias[alias] = realmExecutionsToFlatRows(
      alias,
      f.authenticationExecutions ?? [],
      flowsByAlias,
      configEntries,
      0,
      visited,
    );
  }

  const flowsOut: AuthenticationFlowRepresentation[] = realmFlows.map((f) => {
    const { authenticationExecutions: _a, ...meta } = f;
    return {
      id: meta.id,
      alias: meta.alias,
      description: meta.description,
      providerId: meta.providerId,
      topLevel: meta.topLevel,
      builtIn: meta.builtIn,
    } as AuthenticationFlowRepresentation;
  });

  return {
    realm: realmName,
    exportedAt,
    rootFlowAlias,
    parentOfRootFlowAlias: parentOfRoot,
    flows: flowsOut,
    executionsByFlowAlias,
    authenticatorConfigsByConfigId,
  };
}

function expandableToRealmExecutions(
  nodes: import("./execution-model").ExpandableExecution[],
  authenticatorConfigsByConfigId: Record<string, AuthenticatorConfigRepresentation>,
): RealmAuthenticationExecutionExport[] {
  const out: RealmAuthenticationExecutionExport[] = [];
  for (const node of nodes) {
    if (node.authenticationFlow && node.displayName) {
      out.push({
        authenticatorFlow: true,
        autheticatorFlow: true,
        flowAlias: node.displayName,
        requirement: node.requirement,
        priority:
          (node as AuthenticationExecutionInfoRepresentation & { priority?: number })
            .priority ?? 0,
        userSetupAllowed: !!(node as { userSetupAllowed?: boolean })
          .userSetupAllowed,
      });
    } else {
      const provider = node.providerId?.trim() || "";
      if (!provider) continue;
      const cfgId = (node as { authenticationConfig?: string })
        .authenticationConfig;
      const cfg = cfgId ? authenticatorConfigsByConfigId[cfgId] : undefined;
      const row: RealmAuthenticationExecutionExport = {
        authenticator: provider,
        authenticatorFlow: false,
        autheticatorFlow: false,
        requirement: node.requirement,
        priority:
          (node as AuthenticationExecutionInfoRepresentation & { priority?: number })
            .priority ?? 0,
        userSetupAllowed: !!(node as { userSetupAllowed?: boolean })
          .userSetupAllowed,
      };
      if (cfg?.alias) {
        row.authenticatorConfig = cfg.alias;
      }
      out.push(row);
    }
  }
  return out;
}

/**
 * Build a Keycloak-realm-compatible JSON document for download (subset: auth flows only).
 */
export function authFlowBundleToRealmDocument(
  bundle: AuthFlowBundleShape,
): Record<string, unknown> {
  const aliases = new Set<string>();
  for (const f of bundle.flows) {
    if (f.alias) aliases.add(f.alias);
  }
  for (const k of Object.keys(bundle.executionsByFlowAlias)) {
    if (k) aliases.add(k);
  }
  const sortedAliases = [...aliases].sort((a, b) => a.localeCompare(b));

  const authenticationFlows: RealmAuthenticationFlowExport[] = [];
  for (const alias of sortedAliases) {
    const meta =
      bundle.flows.find((f) => f.alias === alias) ??
      ({
        alias,
        description: "",
        providerId: "basic-flow",
        topLevel: false,
        builtIn: false,
      } as AuthenticationFlowRepresentation);

    const rows = bundle.executionsByFlowAlias[alias];
    const executions: RealmAuthenticationExecutionExport[] = rows?.length
      ? expandableToRealmExecutions(
          new ExecutionList(rows).expandableList,
          bundle.authenticatorConfigsByConfigId,
        )
      : [];

    authenticationFlows.push({
      id: meta.id,
      alias: meta.alias!,
      description: meta.description ?? "",
      providerId: meta.providerId ?? "basic-flow",
      topLevel: !!meta.topLevel,
      builtIn: !!meta.builtIn,
      authenticationExecutions: executions,
    });
  }

  const authenticatorConfig: RealmAuthenticatorConfigEntry[] = Object.values(
    bundle.authenticatorConfigsByConfigId,
  )
    .filter((c) => c && typeof c.id === "string")
    .map((c) => ({
      id: c.id!,
      alias: (c.alias ?? c.id) as string,
      config: (c.config ?? {}) as Record<string, unknown>,
    }))
    .sort(
      (a, b) =>
        a.alias.localeCompare(b.alias) || a.id.localeCompare(b.id),
    );

  return {
    realm: bundle.realm,
    exportedAt: bundle.exportedAt,
    rootFlowAlias: bundle.rootFlowAlias,
    ...(bundle.parentOfRootFlowAlias
      ? { parentOfRootFlowAlias: bundle.parentOfRootFlowAlias }
      : {}),
    authenticationFlows,
    authenticatorConfig,
  };
}
