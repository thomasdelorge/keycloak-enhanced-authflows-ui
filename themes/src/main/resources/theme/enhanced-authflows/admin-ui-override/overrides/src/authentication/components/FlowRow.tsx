/* Upstream : https://github.com/keycloak/keycloak/blob/main/js/apps/admin-ui/src/authentication/components/FlowRow.tsx */

import type { AuthenticationProviderRepresentation } from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";
import { Button, Tooltip } from "@patternfly/react-core";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  PlusCircleIcon,
  SitemapIcon,
  TrashIcon,
} from "@patternfly/react-icons";
import { Td, TreeRowWrapper } from "@patternfly/react-table";
import { useTranslation } from "react-i18next";
import {
  canMoveSibling,
  findNodeById,
  findSiblingContext,
  isPendingSubflowReparentDirtyInDraft,
  isSubflowReparentDirtyVsServer,
  siblingGroupHasAlternativeRequiredConflict,
} from "../flow-sibling-nav";
import type { ExpandableExecution } from "../execution-model";
import { AddFlowDropdown } from "./AddFlowDropdown";
import { EditFlow } from "./EditFlow";
import { ExecutionConfigModal } from "./ExecutionConfigModal";
import { FlowRequirementDropdown } from "./FlowRequirementDropdown";
import { FlowTitle } from "./FlowTitle";
import type { Flow } from "./modals/AddSubFlowModal";

import "./flow-row.css";

type FlowRowProps = {
  builtIn: boolean;
  rootForReorder: ExpandableExecution[];
  execution: ExpandableExecution;
  onRowClick: (execution: ExpandableExecution) => void;
  onRequirementChange: (execution: ExpandableExecution) => void;
  onEditSubFlowMeta: (execution: ExpandableExecution) => void;
  onAddExecution: (
    execution: ExpandableExecution,
    type: AuthenticationProviderRepresentation,
  ) => void;
  onAddFlow: (execution: ExpandableExecution, flow: Flow) => void;
  onDelete: (execution: ExpandableExecution) => void;
  onMoveInDraft: (
    execution: ExpandableExecution,
    direction: "up" | "down",
  ) => void | Promise<void>;
  onReparentSubflow?: (execution: ExpandableExecution) => void;
  /** Root authentication flow alias (top-level parent key for reparent dirty checks). */
  rootFlowAlias: string;
  /** Bumps when the flow tree reloads so config modals refetch server state. */
  configReloadKey?: number;
  /** Server tree baseline for sub-flow name/description dirty state. */
  serverExecutionListRoot?: ExpandableExecution[];
};

function isRequirementDirtyVsBaseline(
  execution: ExpandableExecution,
  serverRoot: ExpandableExecution[] | undefined,
): boolean {
  if (!execution.id || execution.enhancedStagedDelete) return false;
  if (execution.enhancedPendingCreation) {
    return execution.requirement !== "DISABLED";
  }
  if (!serverRoot) return false;
  const serverNode = findNodeById(serverRoot, execution.id);
  if (!serverNode) return false;
  return (
    (execution.requirement ?? "") !== (serverNode.requirement ?? "")
  );
}

function isSubflowMetaDirtyVsBaseline(
  execution: ExpandableExecution,
  serverRoot: ExpandableExecution[] | undefined,
): boolean {
  if (!execution.authenticationFlow || !execution.id) return false;
  const pending = execution.enhancedPendingCreation;
  if (pending?.kind === "subflow") {
    return (
      (execution.displayName ?? "") !== (pending.flow.name ?? "") ||
      (execution.description ?? "") !== (pending.flow.description ?? "")
    );
  }
  if (!serverRoot) return false;
  const serverNode = findNodeById(serverRoot, execution.id);
  if (!serverNode?.authenticationFlow) return false;
  return (
    (execution.displayName ?? "") !== (serverNode.displayName ?? "") ||
    (execution.description ?? "") !== (serverNode.description ?? "")
  );
}

export type FlowType = "flow" | "condition" | "execution" | "step";

const convertToType = (execution: ExpandableExecution): FlowType => {
  if (execution.authenticationFlow) {
    return "flow";
  }
  if (execution.displayName!.startsWith("Condition -")) {
    return "condition";
  }
  if (execution.level === 0) {
    return "execution";
  }
  return "step";
};

export const FlowRow = ({
  builtIn,
  rootForReorder,
  execution,
  onRowClick,
  onRequirementChange,
  onEditSubFlowMeta,
  onAddExecution,
  onAddFlow,
  onDelete,
  onMoveInDraft,
  onReparentSubflow,
  rootFlowAlias,
  configReloadKey = 0,
  serverExecutionListRoot,
}: FlowRowProps) => {
  const { t } = useTranslation();
  const hasSubList = !!execution.executionList?.length;
  const reorderDisabled = builtIn;
  const canUp =
    !reorderDisabled &&
    canMoveSibling(rootForReorder, execution.id!, "up");
  const canDown =
    !reorderDisabled &&
    canMoveSibling(rootForReorder, execution.id!, "down");

  const siblingCtx = execution.id
    ? findSiblingContext(rootForReorder, execution.id)
    : null;
  const siblingAltReqConflict =
    siblingCtx !== null &&
    siblingGroupHasAlternativeRequiredConflict(siblingCtx.siblings);

  const isRequirementDisabled = execution.requirement === "DISABLED";

  const requirementDirty = isRequirementDirtyVsBaseline(
    execution,
    serverExecutionListRoot,
  );
  const subflowMetaDirty = isSubflowMetaDirtyVsBaseline(
    execution,
    serverExecutionListRoot,
  );
  const subflowReparentDirty =
    !!rootFlowAlias &&
    !!serverExecutionListRoot &&
    isSubflowReparentDirtyVsServer(
      execution,
      rootForReorder,
      serverExecutionListRoot,
      rootFlowAlias,
    );
  const pendingSubflowReparentDirty =
    execution.enhancedPendingCreation?.kind === "subflow" &&
    !!rootFlowAlias &&
    isPendingSubflowReparentDirtyInDraft(
      execution,
      rootForReorder,
      rootFlowAlias,
    );
  const reparentIconDirty =
    subflowReparentDirty || pendingSubflowReparentDirty;
  const treeRow = {
    onCollapse: () => onRowClick(execution),
    props: {
      isExpanded: !execution.isCollapsed,
      isDetailsExpanded: !execution.isCollapsed,
      "aria-level": execution.level! + 1,
      "aria-labelledby": execution.id,
      "aria-setsize": hasSubList ? execution.executionList!.length : 0,
    },
  };

  return (
    <>
      <TreeRowWrapper
        row={{ props: treeRow.props }}
        className={[
          "keycloak__authentication__flow-row",
          isRequirementDisabled
            ? "keycloak__authentication__flow-row--requirement-disabled"
            : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <Td className="keycloak__authentication__flow-row__order-cell">
          {!reorderDisabled && (
            <div className="keycloak__authentication__flow-row__order-actions">
              {canUp ? (
                <Button
                  variant="plain"
                  type="button"
                  data-testid={`${execution.id}-order-up`}
                  aria-label={t("flowDetails.moveUp", {
                    defaultValue: "Move up",
                  })}
                  onClick={() => void onMoveInDraft(execution, "up")}
                >
                  <ArrowUpIcon />
                </Button>
              ) : (
                <span
                  className="keycloak__authentication__flow-row__order-spacer"
                  aria-hidden
                />
              )}
              {canDown ? (
                <Button
                  variant="plain"
                  type="button"
                  data-testid={`${execution.id}-order-down`}
                  aria-label={t("flowDetails.moveDown", {
                    defaultValue: "Move down",
                  })}
                  onClick={() => void onMoveInDraft(execution, "down")}
                >
                  <ArrowDownIcon />
                </Button>
              ) : (
                <span
                  className="keycloak__authentication__flow-row__order-spacer"
                  aria-hidden
                />
              )}
            </div>
          )}
        </Td>
        <Td treeRow={treeRow}>
          <div className="keycloak__authentication__flow-row__title-cell">
            {execution.enhancedPendingCreation ? (
              <Tooltip
                content={t("flowDetails.pendingCreationRowHint", {
                  defaultValue: "New row; it will be created on the server when you Save.",
                })}
              >
                <PlusCircleIcon
                  className="keycloak__authentication__flow-row__pending-add-icon"
                  aria-hidden
                />
              </Tooltip>
            ) : null}
            <FlowTitle
              id={execution.id}
              type={convertToType(execution)}
              key={execution.id}
              subtitle={
                (execution.authenticationFlow
                  ? execution.description
                  : execution.alias) || ""
              }
              providerId={execution.providerId!}
              title={execution.displayName!}
              titleMuted={isRequirementDisabled}
            />
          </div>
        </Td>
        <Td className="keycloak__authentication__flow-row__requirement-cell">
          <FlowRequirementDropdown
            flow={execution}
            onChange={onRequirementChange}
            siblingAlternativeRequiredConflict={siblingAltReqConflict}
            requirementDirty={requirementDirty}
          />
        </Td>
        {(!execution.authenticationFlow || builtIn) && (
          <>
            <Td isActionCell />
            <Td isActionCell />
          </>
        )}
        <Td isActionCell>
          <div className="pf-v5-u-display-inline-flex pf-v5-u-align-items-center pf-v5-u-flex-wrap-wrap pf-v5-u-gap-sm">
            <ExecutionConfigModal
              key={`exec-cfg-${execution.id}-${configReloadKey}`}
              execution={execution}
            />
          </div>
        </Td>

        {execution.authenticationFlow && !builtIn && (
          <>
            <Td isActionCell>
              <AddFlowDropdown
                execution={execution}
                onAddExecution={onAddExecution}
                onAddFlow={onAddFlow}
              />
            </Td>
            <Td isActionCell>
              <EditFlow
                execution={execution}
                onRowChange={onEditSubFlowMeta}
                subflowMetaDirty={subflowMetaDirty}
              />
            </Td>
            {onReparentSubflow ? (
              <Td isActionCell>
                {!execution.enhancedPendingCreation ||
                execution.enhancedPendingCreation.kind === "subflow" ? (
                  <Tooltip
                    content={
                      reparentIconDirty
                        ? t("flowDetails.reparentPendingSave", {
                            defaultValue:
                              "Parent change is pending. Click Save to apply it on the server.",
                          })
                        : t("flowDetails.reparentSubflowAction", {
                            defaultValue: "Change parent flow",
                          })
                    }
                  >
                    <Button
                      variant="plain"
                      type="button"
                      className={
                        reparentIconDirty
                          ? "keycloak__authentication__flow-row__reparent--dirty"
                          : undefined
                      }
                      data-testid={`${execution.displayName}-reparent`}
                      aria-label={t("flowDetails.reparentSubflowAction", {
                        defaultValue: "Change parent flow",
                      })}
                      onClick={() => {
                        onReparentSubflow(execution);
                      }}
                    >
                      <SitemapIcon />
                    </Button>
                  </Tooltip>
                ) : null}
              </Td>
            ) : null}
          </>
        )}
        {onReparentSubflow &&
        (!execution.authenticationFlow || builtIn) && (
          <Td isActionCell />
        )}
        <Td isActionCell>
          {!builtIn && (
            <Tooltip
              content={
                execution.enhancedStagedDelete
                  ? t("flowDetails.restoreStagedDelete", {
                      defaultValue: "Restore this row (undo removal before Save).",
                    })
                  : execution.enhancedPendingCreation
                    ? t("flowDetails.removePendingAdd", {
                        defaultValue: "Remove this new row from the draft.",
                      })
                    : t("delete")
              }
            >
              <Button
                variant="plain"
                data-testid={`${execution.displayName}-delete`}
                aria-label={
                  execution.enhancedStagedDelete
                    ? t("flowDetails.restoreStagedDelete", {
                        defaultValue: "Restore this row (undo removal before Save).",
                      })
                    : execution.enhancedPendingCreation
                      ? t("flowDetails.removePendingAdd", {
                          defaultValue: "Remove this new row from the draft.",
                        })
                      : t("delete")
                }
                onClick={() => onDelete(execution)}
              >
                <TrashIcon
                  className={
                    execution.enhancedStagedDelete
                      ? "keycloak__authentication__flow-row__trash--staged-delete"
                      : undefined
                  }
                />
              </Button>
            </Tooltip>
          )}
        </Td>
      </TreeRowWrapper>
      {!execution.isCollapsed &&
        hasSubList &&
        execution.executionList?.map((ex) => (
          <FlowRow
            builtIn={builtIn}
            rootForReorder={rootForReorder}
            key={ex.id}
            execution={ex}
            onRowClick={onRowClick}
            onRequirementChange={onRequirementChange}
            onEditSubFlowMeta={onEditSubFlowMeta}
            onAddExecution={onAddExecution}
            onAddFlow={onAddFlow}
            onDelete={onDelete}
            onMoveInDraft={onMoveInDraft}
            onReparentSubflow={onReparentSubflow}
            rootFlowAlias={rootFlowAlias}
            configReloadKey={configReloadKey}
            serverExecutionListRoot={serverExecutionListRoot}
          />
        ))}
    </>
  );
};
