import { describe, expect, it } from "vitest";
import type { AuthFlowBundleV1 } from "../../themes/src/main/resources/theme/enhanced-authflows/admin-ui-override/overrides/src/authentication/auth-flow-io";
import {
  buildAliasMap,
  buildImportedAuthenticatorConfigAliases,
  importRootAliasesFromMap,
} from "../../themes/src/main/resources/theme/enhanced-authflows/admin-ui-override/overrides/src/authentication/auth-flow-import-apply";

function minimalBundle(
  overrides: Partial<AuthFlowBundleV1> = {},
): AuthFlowBundleV1 {
  return {
    realm: "r",
    exportedAt: "t",
    rootFlowAlias: "browser",
    flows: [
      {
        alias: "browser",
        topLevel: true,
        providerId: "basic-flow",
      } as AuthFlowBundleV1["flows"][0],
    ],
    executionsByFlowAlias: { browser: [] },
    authenticatorConfigsByConfigId: {},
    ...overrides,
  };
}

describe("buildAliasMap", () => {
  it("applies prefix when no conflict", () => {
    const bundle = minimalBundle();
    const map = buildAliasMap(bundle, new Set(["other"]), {
      selectedFlowAliases: new Set(["browser"]),
      aliasPrefix: "imp_",
      onConflict: "skip",
    });
    expect(map.get("browser")).toBe("imp_browser");
  });

  it("uses suffix mode when target is taken", () => {
    const bundle = minimalBundle();
    const map = buildAliasMap(bundle, new Set(["imp_browser"]), {
      selectedFlowAliases: new Set(["browser"]),
      aliasPrefix: "imp_",
      onConflict: "suffix",
      conflictSuffix: "_new",
    });
    expect(map.get("browser")).toBe("imp_browser_new");
  });

  it("skips mapping on conflict when mode is skip", () => {
    const bundle = minimalBundle();
    const map = buildAliasMap(bundle, new Set(["imp_browser"]), {
      selectedFlowAliases: new Set(["browser"]),
      aliasPrefix: "imp_",
      onConflict: "skip",
    });
    expect(map.has("browser")).toBe(false);
  });
});

describe("importRootAliasesFromMap", () => {
  it("treats top-level mapped flow as root", () => {
    const bundle = minimalBundle();
    const aliasMap = new Map([["browser", "imp_browser"]]);
    const roots = importRootAliasesFromMap(
      bundle,
      aliasMap,
      new Set<string>(),
    );
    expect(roots).toEqual(["browser"]);
  });
});

describe("buildImportedAuthenticatorConfigAliases", () => {
  it("allocates new alias per config id", () => {
    const cfgId = "config-id-1";
    const bundle = minimalBundle({
      executionsByFlowAlias: {
        browser: [
          {
            id: "exec-1",
            providerId: "cookie",
            authenticationConfig: cfgId,
            authenticationFlow: false,
            requirement: "REQUIRED",
            displayName: "cookie",
            requirementChoices: [],
            configurable: true,
            level: 0,
            index: 0,
          } as AuthFlowBundleV1["executionsByFlowAlias"]["browser"][0],
        ],
      },
      authenticatorConfigsByConfigId: {
        [cfgId]: {
          id: cfgId,
          alias: "cookie config",
          config: { x: "1" },
        },
      },
    });
    const aliasMap = new Map([["browser", "pref_browser"]]);
    const out = buildImportedAuthenticatorConfigAliases(bundle, aliasMap);
    expect(out.get(cfgId)).toMatch(/^pref_browser-cookie-config/);
  });
});
