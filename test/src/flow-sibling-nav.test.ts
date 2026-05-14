import { describe, expect, it } from "vitest";
import type { ExpandableExecution } from "../../themes/src/main/resources/theme/enhanced-authflows/admin-ui-override/overrides/src/authentication/execution-model";
import {
  canMoveSibling,
  executionFlatIdOrderFromApi,
  findNodeById,
  findSiblingContext,
  isSubflowReparentDirtyVsServer,
  orderIdsFromTreeExpanded,
  parentStructuralKeyForExecution,
} from "../../themes/src/main/resources/theme/enhanced-authflows/admin-ui-override/overrides/src/authentication/flow-sibling-nav";

function ex(
  partial: Partial<ExpandableExecution> & { id: string },
): ExpandableExecution {
  return {
    requirement: "REQUIRED",
    displayName: partial.id,
    requirementChoices: [],
    configurable: false,
    providerId: "noop",
    authenticationFlow: false,
    level: 0,
    index: 0,
    isCollapsed: false,
    ...partial,
  } as ExpandableExecution;
}

describe("executionFlatIdOrderFromApi", () => {
  it("maps row ids in order", () => {
    expect(
      executionFlatIdOrderFromApi([
        { id: "a" } as never,
        { id: "b" } as never,
      ]),
    ).toEqual(["a", "b"]);
  });

  it("filters falsy ids", () => {
    expect(
      executionFlatIdOrderFromApi([{ id: "" } as never, { id: "z" } as never]),
    ).toEqual(["z"]);
  });
});

describe("findNodeById / findSiblingContext", () => {
  const tree: ExpandableExecution[] = [
    ex({
      id: "root",
      authenticationFlow: true,
      displayName: "Root",
      executionList: [
        ex({ id: "c1" }),
        ex({
          id: "sub",
          authenticationFlow: true,
          displayName: "Sub",
          executionList: [ex({ id: "leaf" })],
        }),
      ],
    }),
  ];

  it("finds nested node", () => {
    expect(findNodeById(tree, "leaf")?.id).toBe("leaf");
    expect(findNodeById(tree, "missing")).toBeNull();
  });

  it("returns sibling context", () => {
    const ctx = findSiblingContext(tree, "c1");
    expect(ctx?.index).toBe(0);
    expect(ctx?.siblings.length).toBe(2);
  });
});

describe("orderIdsFromTreeExpanded", () => {
  it("dfs collects ids ignoring collapse", () => {
    const tree: ExpandableExecution[] = [
      ex({
        id: "a",
        isCollapsed: true,
        executionList: [ex({ id: "b" })],
      }),
    ];
    expect(orderIdsFromTreeExpanded(tree)).toEqual(["a", "b"]);
  });
});

describe("canMoveSibling", () => {
  it("blocks move up when first", () => {
    const tree: ExpandableExecution[] = [
      ex({ id: "first" }),
      ex({ id: "second" }),
    ];
    expect(canMoveSibling(tree, "first", "up")).toBe(false);
    expect(canMoveSibling(tree, "second", "up")).toBe(true);
  });
});

describe("isSubflowReparentDirtyVsServer (rename vs reparent)", () => {
  const rootAlias = "top";

  function flowHeader(
    id: string,
    displayName: string,
    children: ExpandableExecution[],
  ): ExpandableExecution {
    return ex({
      id,
      authenticationFlow: true,
      displayName,
      providerId: "basic-flow",
      executionList: children,
    });
  }

  it("is not dirty when only parent displayName changed (same parent execution id)", () => {
    const sub = flowHeader(
      "sf1",
      "browser-AAD Browser - Conditional Organization",
      [],
    );
    const server: ExpandableExecution[] = [
      flowHeader("p1", "browser-AAD Organization", [sub]),
    ];
    const draft: ExpandableExecution[] = [
      flowHeader("p1", "browser-copy Organization", [
        { ...sub } as ExpandableExecution,
      ]),
    ];
    const child = findNodeById(draft, "sf1")!;
    expect(
      parentStructuralKeyForExecution(draft, "sf1", rootAlias),
    ).toBe("node:p1");
    expect(
      parentStructuralKeyForExecution(server, "sf1", rootAlias),
    ).toBe("node:p1");
    expect(
      isSubflowReparentDirtyVsServer(child, draft, server, rootAlias),
    ).toBe(false);
  });

  it("is dirty when parent execution id differs", () => {
    const sub = flowHeader("sf1", "Child", []);
    const server: ExpandableExecution[] = [flowHeader("p1", "Parent A", [sub])];
    const draft: ExpandableExecution[] = [flowHeader("p2", "Parent B", [{ ...sub }])];
    const child = findNodeById(draft, "sf1")!;
    expect(isSubflowReparentDirtyVsServer(child, draft, server, rootAlias)).toBe(
      true,
    );
  });
});
