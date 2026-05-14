import { describe, expect, it } from "vitest";
import {
  parseAuthFlowImportJson,
  type AuthFlowBundleV1,
} from "../../themes/src/main/resources/theme/enhanced-authflows/admin-ui-override/overrides/src/authentication/auth-flow-io";

const minimalRealmDoc = () =>
  ({
    realm: "test-realm",
    authenticationFlows: [
      {
        alias: "browser",
        topLevel: true,
        providerId: "basic-flow",
        authenticationExecutions: [],
      },
    ],
  }) as Record<string, unknown>;

describe("parseAuthFlowImportJson", () => {
  it("rejects non-object input", () => {
    expect(() => parseAuthFlowImportJson(null)).toThrow(
      "Invalid file: expected a JSON object.",
    );
    expect(() => parseAuthFlowImportJson("x")).toThrow(
      "Invalid file: expected a JSON object.",
    );
  });

  it("rejects object without authenticationFlows shape", () => {
    expect(() => parseAuthFlowImportJson({})).toThrow(
      "Invalid file: expected a Keycloak realm document with a non-empty authenticationFlows array.",
    );
    expect(() =>
      parseAuthFlowImportJson({ authenticationFlows: [] }),
    ).toThrow(
      "Invalid file: expected a Keycloak realm document with a non-empty authenticationFlows array.",
    );
  });

  it("parses minimal realm slice", () => {
    const bundle = parseAuthFlowImportJson(minimalRealmDoc());
    expect(bundle.realm).toBe("test-realm");
    expect(bundle.rootFlowAlias).toBe("browser");
    expect(bundle.flows.some((f) => f.alias === "browser")).toBe(true);
    expect(bundle.executionsByFlowAlias.browser).toEqual([]);
  });
});

describe("AuthFlowBundleV1 typing helper", () => {
  it("builds a typed minimal bundle for other tests", () => {
    const b: AuthFlowBundleV1 = {
      realm: "r",
      exportedAt: "2000-01-01T00:00:00.000Z",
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
    };
    expect(b.rootFlowAlias).toBe("browser");
  });
});
