import { describe, expect, it } from "vitest";
import {
  authFlowBundleToRealmDocument,
  isRealmAuthenticationFlowsDocument,
  normalizeAuthenticatorConfigMap,
  realmDocumentToAuthFlowBundle,
  resolveAuthenticatorConfigId,
} from "../../themes/src/main/resources/theme/enhanced-authflows/admin-ui-override/overrides/src/authentication/auth-flow-realm-format";

describe("isRealmAuthenticationFlowsDocument", () => {
  it("returns false for invalid payloads", () => {
    expect(isRealmAuthenticationFlowsDocument(null)).toBe(false);
    expect(isRealmAuthenticationFlowsDocument({})).toBe(false);
    expect(isRealmAuthenticationFlowsDocument({ authenticationFlows: [] })).toBe(
      false,
    );
  });

  it("returns true for minimal valid slice", () => {
    expect(
      isRealmAuthenticationFlowsDocument({
        authenticationFlows: [{ alias: "browser" }],
      }),
    ).toBe(true);
  });
});

describe("normalizeAuthenticatorConfigMap", () => {
  it("returns empty for non-objects", () => {
    expect(normalizeAuthenticatorConfigMap(null)).toEqual({});
    expect(normalizeAuthenticatorConfigMap([])).toEqual({});
  });

  it("normalizes primitives and first array element", () => {
    expect(
      normalizeAuthenticatorConfigMap({
        a: 1,
        b: ["x", "y"],
        c: { skip: true },
      }),
    ).toEqual({ a: "1", b: "x" });
  });
});

describe("resolveAuthenticatorConfigId", () => {
  const configs = [
    { id: "uuid-a", alias: "dup", config: {} },
    { id: "uuid-b", alias: "dup", config: {} },
    { id: "uuid-c", alias: "only", config: {} },
  ];

  it("resolves by id", () => {
    expect(resolveAuthenticatorConfigId("uuid-c", configs)).toBe("uuid-c");
  });

  it("resolves duplicate aliases to stable smallest id", () => {
    const r = resolveAuthenticatorConfigId("dup", configs);
    expect(r).toBe("uuid-a");
  });
});

describe("realmDocumentToAuthFlowBundle / authFlowBundleToRealmDocument", () => {
  const doc = {
    realm: "acme",
    authenticationFlows: [
      {
        alias: "browser",
        topLevel: true,
        providerId: "basic-flow",
        authenticationExecutions: [],
      },
    ],
  };

  it("round-trips minimal flow metadata", () => {
    const bundle = realmDocumentToAuthFlowBundle(doc);
    expect(bundle.realm).toBe("acme");
    expect(bundle.rootFlowAlias).toBe("browser");

    const out = authFlowBundleToRealmDocument(bundle);
    const flows = out.authenticationFlows as { alias: string }[];
    expect(Array.isArray(flows)).toBe(true);
    expect(flows.some((f) => f.alias === "browser")).toBe(true);
  });
});
