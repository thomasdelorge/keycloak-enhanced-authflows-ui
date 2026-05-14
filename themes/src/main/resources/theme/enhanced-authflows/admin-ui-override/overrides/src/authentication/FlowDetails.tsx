/* Upstream : https://github.com/keycloak/keycloak/blob/main/js/apps/admin-ui/src/authentication/FlowDetails.tsx */

import AuthenticationFlowRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticationFlowRepresentation";
import type { AuthenticationProviderRepresentation } from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";
import AuthenticatorConfigRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";
import { useAlerts, useFetch } from "@keycloak/keycloak-ui-shared";
import {
  Alert,
  AlertVariant,
  Button,
  ButtonVariant,
  DropdownItem,
  Label,
  PageSection,
  ToggleGroup,
  ToggleGroupItem,
  Toolbar,
  ToolbarContent,
  ToolbarItem,
  Tooltip,
} from "@patternfly/react-core";
import { DomainIcon, TableIcon } from "@patternfly/react-icons";
import { Table, Tbody } from "@patternfly/react-table";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { useAdminClient } from "../admin-client";
import { useConfirmDialog } from "../components/confirm-dialog/ConfirmDialog";
import { ViewHeader } from "../components/view-header/ViewHeader";
import { useRealm } from "../context/realm-context/RealmContext";
import useToggle from "../utils/useToggle";
import { BindFlowDialog } from "./BindFlowDialog";
import { BuildInLabel } from "./BuildInLabel";
import { DuplicateFlowModal } from "./DuplicateFlowModal";
import { EditFlowModal } from "./EditFlowModal";
import { EmptyExecutionState } from "./EmptyExecutionState";
import { AuthenticationProviderContextProvider } from "./components/AuthenticationProviderContext";
import { AuthFlowExportNestedModal } from "./components/AuthFlowExportNestedModal";
import { AuthFlowImportModal } from "./components/AuthFlowImportModal";
import { AuthFlowsUiDebugRevision } from "./components/AuthFlowsUiDebugRevision";
import { FlowDiagram } from "./components/FlowDiagram";
import { FlowHeader } from "./components/FlowHeader";
import { FlowRow } from "./components/FlowRow";
import { SubflowReparentModal } from "./components/SubflowReparentModal";
import { AddStepModal } from "./components/modals/AddStepModal";
import { AddSubFlowModal, Flow } from "./components/modals/AddSubFlowModal";
import type { ConfigDraftValue } from "./flow-details-editor-context";
import { FlowEditorContext } from "./flow-details-editor-context";
import {
  applyCollapsedFromPrevious,
  canMoveSibling,
  collectAllExecutionIdsInSubtree,
  collectReparentDirtySubflowIds,
  deepCloneExpandableList,
  executionDepthUnderRoot,
  expandableTreeHasSiblingRequirementMixConflict,
  findNodeById,
  findSiblingContext,
  findSubflowByDisplayName,
  moveSiblingInTree,
  moveSubflowToParentInDraft,
  orderIdsFromTreeExpanded,
  parentFlowAliasForExecution,
  postOrderPendingDeleteIds,
  removeExecutionNodeByIdFromTree,
  syncDraftExecutionIdsFromServerTree,
  toAdminUpdateExecutionPayload,
} from "./flow-sibling-nav";
import {
  ExecutionList,
  ExpandableExecution,
  IndexChange,
  LevelChange,
} from "./execution-model";
import { toAuthentication } from "./routes/Authentication";
import { toFlow, type FlowParams } from "./routes/Flow";
import {
  appendPendingNodeToDraftTree,
  buildPendingExecutionExpandable,
  buildPendingSubflowExpandable,
  collectPendingCreationPayloadsForSave,
  findSubflowExecutionIdInFlatRows,
  pendingCreationNodeId,
  remapPendingCreationServerIdsInTree,
  stripDraftForOrderSync,
} from "./draft-pending-tree";
import { newPendingCreationClientKey } from "./pending-flow-creations";
import {
  collectRequirementMap,
  collectSubflowAliases,
  computeHasUnsavedChanges,
  remapConfigDraftExecutionIds,
} from "./flow-details-draft-state";
import {
  collectPendingRequirementUpdates,
  indexExpandableExecutionsById,
  listExecIdsWhereDraftChangesDisabledServerRequirement,
} from "./flow-details-server-sync-pure";
import { runAuthenticationOrderSync } from "./flow-details-order-sync-runner";

import "./flow-details.css";

export { providerConditionFilter } from "./flow-details-draft-state";

export default function FlowDetails() {
  const { adminClient } = useAdminClient();

  const { t } = useTranslation();
  const { realm } = useRealm();
  const { addAlert, addError } = useAlerts();
  const { id, usedBy, builtIn } = useParams<FlowParams>();
  const navigate = useNavigate();
  const [key, setKey] = useState(0);
  const refresh = () => setKey(new Date().getTime());

  const [tableView, setTableView] = useState(true);
  const [flow, setFlow] = useState<AuthenticationFlowRepresentation>();
  const [serverExecutionList, setServerExecutionList] =
    useState<ExecutionList>();
  const serverListRef = useRef<ExecutionList | undefined>(undefined);

  const [draftExpandableList, setDraftExpandableList] = useState<
    ExpandableExecution[] | undefined
  >();
  const [configDraft, setConfigDraftState] = useState<
    Record<string, ConfigDraftValue>
  >({});
  const [dirty, setDirty] = useState(false);
  const [pendingDeleteExecutionIds, setPendingDeleteExecutionIds] = useState<
    string[]
  >([]);

  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [reparentSubflow, setReparentSubflow] = useState<
    ExpandableExecution | undefined
  >();

  const [showAddExecutionDialog, setShowAddExecutionDialog] =
    useState<boolean>();
  const [showAddSubFlowDialog, setShowSubFlowDialog] = useState<boolean>();
  const [selectedExecution, setSelectedExecution] =
    useState<ExpandableExecution>();
  const [open, toggleOpen, setOpen] = useToggle();
  const [edit, setEdit] = useState(false);
  const [bindFlowOpen, toggleBindFlow] = useToggle();

  useEffect(() => {
    serverListRef.current = serverExecutionList;
  }, [serverExecutionList]);

  useFetch(
    async () => {
      const flows = await adminClient.authenticationManagement.getFlows();
      const flowFound = flows.find((f) => f.id === id);
      if (!flowFound) {
        throw new Error(t("notFound"));
      }

      const executions =
        await adminClient.authenticationManagement.getExecutions({
          flow: flowFound.alias!,
        });
      return { flow: flowFound, executions };
    },
    ({ flow: fl, executions }) => {
      setFlow(fl);
      const el = new ExecutionList(executions);
      setServerExecutionList(el);
      setDraftExpandableList((prevDraft) => {
        const next = deepCloneExpandableList(el.expandableList);
        applyCollapsedFromPrevious(next, prevDraft);
        return next;
      });
      setConfigDraftState({});
      setDirty(false);
    },
    [key],
  );

  const setConfigDraftEntry = useCallback(
    (executionId: string, value: ConfigDraftValue) => {
      setConfigDraftState((prev) => ({ ...prev, [executionId]: value }));
      setDirty(true);
    },
    [],
  );

  const subflowAliasOptions = useMemo(
    () => collectSubflowAliases(draftExpandableList ?? []),
    [draftExpandableList],
  );

  const siblingRequirementMixConflict = useMemo(
    () =>
      draftExpandableList
        ? expandableTreeHasSiblingRequirementMixConflict(draftExpandableList)
        : false,
    [draftExpandableList],
  );

  const executeChange = async (
    ex: AuthenticationFlowRepresentation | ExpandableExecution,
    change: LevelChange | IndexChange,
    opts?: { silent?: boolean },
  ) => {
    try {
      let execId = ex.id!;
      if ("parent" in change) {
        let config: AuthenticatorConfigRepresentation = {};
        if ("authenticationConfig" in ex) {
          config = await adminClient.authenticationManagement.getConfig({
            id: ex.authenticationConfig as string,
          });
        }

        try {
          await adminClient.authenticationManagement.delExecution({ id: execId });
        } catch {
          /* already deleted */
        }
        if ("authenticationFlow" in ex) {
          const executionFlow = ex as ExpandableExecution;
          const result = await adminClient.authenticationManagement.addFlowToFlow({
            flow: change.parent?.displayName! || flow?.alias!,
            alias: executionFlow.displayName!,
            description: executionFlow.description!,
            provider: ex.providerId!,
            type: "basic-flow",
          });
          execId = result.id!;
          ex.executionList?.forEach((e, i) =>
            void executeChange(
              e,
              {
                parent: { ...ex, id: result.id },
                newIndex: i,
                oldIndex: i,
              },
              opts,
            ),
          );
        } else {
          const result = await adminClient.authenticationManagement.addExecutionToFlow({
            flow: change.parent?.displayName! || flow?.alias!,
            provider: ex.providerId!,
          });

          if (config.id) {
            const newConfig = {
              id: result.id,
              alias: config.alias,
              config: config.config,
            };
            await adminClient.authenticationManagement.createConfig(newConfig);
          }

          execId = result.id!;
        }
      }
      const times = change.newIndex - change.oldIndex;
      for (let index = 0; index < Math.abs(times); index++) {
        if (times > 0) {
          await adminClient.authenticationManagement.lowerPriorityExecution({
            id: execId,
          });
        } else {
          await adminClient.authenticationManagement.raisePriorityExecution({
            id: execId,
          });
        }
      }
      if (!opts?.silent) {
        refresh();
        addAlert(t("updateFlowSuccess"), AlertVariant.success);
      }
    } catch (error: unknown) {
      addError("updateFlowError", error);
      throw error;
    }
  };

  const performReparentSubflow = async (targetParentAlias: string) => {
    if (
      !reparentSubflow?.id ||
      !flow?.alias ||
      !draftExpandableList ||
      !serverExecutionList
    ) {
      return;
    }
    const ctx = findSiblingContext(draftExpandableList, reparentSubflow.id);
    const currentParent = ctx?.parent?.displayName ?? flow.alias;
    if (currentParent === targetParentAlias) {
      setReparentSubflow(undefined);
      return;
    }
    if (
      targetParentAlias !== flow.alias &&
      !findSubflowByDisplayName(draftExpandableList, targetParentAlias)
    ) {
      addError(
        "updateFlowError",
        new Error(
          t("flowDetails.reparentParentNotFound", {
            defaultValue: "Parent flow not found in tree.",
          }),
        ),
      );
      return;
    }
    const nextDraft = deepCloneExpandableList(draftExpandableList);
    if (
      !moveSubflowToParentInDraft(
        nextDraft,
        reparentSubflow.id,
        targetParentAlias,
        flow.alias,
      )
    ) {
      addError(
        "updateFlowError",
        new Error(
          t("flowDetails.reparentInvalidMove", {
            defaultValue:
              "Cannot move this sub-flow to the selected parent (cycle or invalid target).",
          }),
        ),
      );
      return;
    }
    setDraftExpandableList(nextDraft);
    setReparentSubflow(undefined);
    setDirty(
      computeHasUnsavedChanges(
        nextDraft,
        serverExecutionList,
        pendingDeleteExecutionIds,
        configDraft,
        flow.alias,
      ),
    );
  };

  /** false if order sync failed */
  const syncOrderToServer = async (
    draftSource: ExpandableExecution[],
  ): Promise<boolean> => {
    if (!flow?.alias) return true;

    const wantExpanded = orderIdsFromTreeExpanded(draftSource);

    return runAuthenticationOrderSync({
      wantExpanded,
      deps: {
        getRows: () =>
          adminClient.authenticationManagement.getExecutions({
            flow: flow.alias!,
          }),
        raisePriority: (id) =>
          adminClient.authenticationManagement.raisePriorityExecution({ id }),
        lowerPriority: (id) =>
          adminClient.authenticationManagement.lowerPriorityExecution({ id }),
        onRowsRefresh: (rows) => {
          serverListRef.current = new ExecutionList(rows);
        },
        onError: (e) => addError("updateFlowError", e),
      },
    });
  };

  const updateDraftSubFlowMeta = (execution: ExpandableExecution) => {
    if (!draftExpandableList || !serverExecutionList || !flow?.alias) return;
    const next = deepCloneExpandableList(draftExpandableList);
    const node = findNodeById(next, execution.id!);
    if (node?.authenticationFlow) {
      node.displayName = execution.displayName;
      node.description = execution.description;
    }
    setDraftExpandableList(next);
    setDirty(
      computeHasUnsavedChanges(
        next,
        serverExecutionList,
        pendingDeleteExecutionIds,
        configDraft,
        flow.alias,
      ),
    );
  };

  const saveDraftToServer = async () => {
    if (!flow?.alias || !draftExpandableList || !serverExecutionList) return;
    const draftWorking = deepCloneExpandableList(draftExpandableList);
    let workingConfigDraft: Record<string, ConfigDraftValue> = { ...configDraft };
    try {
      const toDelete = [...pendingDeleteExecutionIds];
      if (toDelete.length > 0) {
        const deleteOrder = postOrderPendingDeleteIds(
          toDelete,
          serverExecutionList.expandableList,
        );
        for (const delId of deleteOrder) {
          await adminClient.authenticationManagement.delExecution({
            id: delId,
          });
        }
        setPendingDeleteExecutionIds([]);
        const rowsAfterDel =
          await adminClient.authenticationManagement.getExecutions({
            flow: flow.alias!,
          });
        const elDel = new ExecutionList(rowsAfterDel);
        setServerExecutionList(elDel);
        serverListRef.current = elDel;
      }

      let reparentFlushIters = 0;
      for (;;) {
        const sel = serverListRef.current?.expandableList;
        if (!sel) break;
        const dirtyReparent = collectReparentDirtySubflowIds(
          draftWorking,
          sel,
          flow.alias,
        );
        if (dirtyReparent.length === 0) break;
        if (reparentFlushIters++ > 48) {
          addError(
            "updateFlowError",
            new Error(
              "flushReparent: too many iterations (draft vs server could not be reconciled).",
            ),
          );
          if (toDelete.length > 0) refresh();
          return;
        }
        dirtyReparent.sort(
          (a, b) =>
            executionDepthUnderRoot(draftWorking, b) -
            executionDepthUnderRoot(draftWorking, a),
        );
        const rid = dirtyReparent[0]!;
        const node = findNodeById(draftWorking, rid);
        if (!node?.authenticationFlow) break;
        const parentAlias = parentFlowAliasForExecution(
          draftWorking,
          rid,
          flow.alias,
        );
        if (parentAlias == null) break;
        const parentNode =
          parentAlias === flow.alias
            ? undefined
            : findSubflowByDisplayName(draftWorking, parentAlias);
        if (parentAlias !== flow.alias && !parentNode) {
          addError(
            "updateFlowError",
            new Error(
              t("flowDetails.reparentParentNotFound", {
                defaultValue: "Parent flow not found in tree.",
              }),
            ),
          );
          if (toDelete.length > 0) refresh();
          return;
        }
        try {
          await executeChange(node, new LevelChange(0, 0, parentNode), {
            silent: true,
          });
        } catch {
          if (toDelete.length > 0) refresh();
          return;
        }
        const rowsRp =
          await adminClient.authenticationManagement.getExecutions({
            flow: flow.alias!,
          });
        const elRp = new ExecutionList(rowsRp);
        serverListRef.current = elRp;
        setServerExecutionList(elRp);
        const idChanges = syncDraftExecutionIdsFromServerTree(
          draftWorking,
          elRp.expandableList,
        );
        workingConfigDraft = remapConfigDraftExecutionIds(
          workingConfigDraft,
          idChanges,
        );
      }

      /** Re-enable (server DISABLED -> draft non-DISABLED) before order sync: Keycloak
       *  raise/lower is often a no-op while the execution is still DISABLED on the server. */
      const elForEnablePass = serverListRef.current;
      if (elForEnablePass?.expandableList) {
        const draftReqPre = collectRequirementMap(draftWorking);
        const serverReqPre = collectRequirementMap(
          elForEnablePass.expandableList,
        );
        let didEnable = false;
        for (const execId of listExecIdsWhereDraftChangesDisabledServerRequirement(
          draftReqPre,
          serverReqPre,
        )) {
          const serverRow = findNodeById(
            elForEnablePass.expandableList,
            execId,
          );
          if (!serverRow) continue;
          await adminClient.authenticationManagement.updateExecution(
            { flow: flow.alias! },
            toAdminUpdateExecutionPayload(serverRow, {
              requirement: draftReqPre[execId],
            }) as never,
          );
          didEnable = true;
        }
        if (didEnable) {
          const rowsAfterEnable =
            await adminClient.authenticationManagement.getExecutions({
              flow: flow.alias!,
            });
          const elEn = new ExecutionList(rowsAfterEnable);
          serverListRef.current = elEn;
          setServerExecutionList(elEn);
        }
      }

      const draftForOrder = stripDraftForOrderSync(
        draftWorking,
        new Set(toDelete),
      );
      const synced = await syncOrderToServer(draftForOrder);
      if (!synced) {
        if (toDelete.length > 0) refresh();
        return;
      }

      const elAfter = serverListRef.current;
      if (!elAfter) return;

      /** Sub-flow renames first (after order): server aliases must match draft before
       *  requirement churn and pending-creation flush (`addExecutionToFlow` uses parent alias). */
      const serverByIdForMeta = indexExpandableExecutionsById(
        elAfter.expandableList,
      );

      const syncSubflowMetaFromDraft = async (nodes: ExpandableExecution[]) => {
        for (const d of nodes) {
          if (
            d.authenticationFlow &&
            d.id &&
            !d.enhancedPendingCreation &&
            !d.enhancedStagedDelete
          ) {
            const s = serverByIdForMeta.get(d.id);
            if (
              s &&
              (d.displayName !== s.displayName ||
                (d.description ?? "") !== (s.description ?? ""))
            ) {
              await adminClient.authenticationManagement.updateExecution(
                { flow: flow.alias! },
                toAdminUpdateExecutionPayload(s, {
                  displayName: d.displayName,
                  description: d.description ?? "",
                }) as never,
              );
            }
          }
          if (d.executionList?.length) {
            await syncSubflowMetaFromDraft(d.executionList);
          }
        }
      };
      await syncSubflowMetaFromDraft(draftWorking);

      const rowsAfterSubflowMeta =
        await adminClient.authenticationManagement.getExecutions({
          flow: flow.alias!,
        });
      const elAfterSubflowMeta = new ExecutionList(rowsAfterSubflowMeta);
      serverListRef.current = elAfterSubflowMeta;
      setServerExecutionList(elAfterSubflowMeta);

      const draftReq = collectRequirementMap(draftWorking);
      const serverReq = collectRequirementMap(elAfterSubflowMeta.expandableList);
      for (const { execId, requirement } of collectPendingRequirementUpdates(
        draftReq,
        serverReq,
      )) {
        const serverRow = findNodeById(
          elAfterSubflowMeta.expandableList,
          execId,
        );
        if (!serverRow) continue;
        await adminClient.authenticationManagement.updateExecution(
          { flow: flow.alias! },
          toAdminUpdateExecutionPayload(serverRow, {
            requirement,
          }) as never,
        );
      }

      const rowsAfterRequirements =
        await adminClient.authenticationManagement.getExecutions({
          flow: flow.alias!,
        });
      const elAfterRequirements = new ExecutionList(rowsAfterRequirements);
      serverListRef.current = elAfterRequirements;
      setServerExecutionList(elAfterRequirements);

      const freshEl = elAfterRequirements;

      for (const [execId, val] of Object.entries(workingConfigDraft)) {
        if (val === undefined) continue;
        if (execId.startsWith("ea-pending-")) continue;
        const node = findNodeById(freshEl.expandableList, execId);
        const existingCfgId = node?.authenticationConfig;

        if (val === "DELETE") {
          if (typeof existingCfgId === "string") {
            await adminClient.authenticationManagement.delConfig({
              id: existingCfgId,
            });
          }
          continue;
        }

        const cfg = val as AuthenticatorConfigRepresentation;
        if (typeof existingCfgId === "string") {
          await adminClient.authenticationManagement.updateConfig({
            id: existingCfgId,
            alias: cfg.alias!,
            config: cfg.config || {},
          });
        } else {
          await adminClient.authenticationManagement.createConfig({
            id: execId,
            alias: cfg.alias!,
            config: cfg.config || {},
          });
        }
      }

      const creationsQueue = collectPendingCreationPayloadsForSave(
        draftWorking,
        flow.alias!,
      );
      const pendingIdToServerId = new Map<string, string>();

      for (const item of creationsQueue) {
        const pendingId = pendingCreationNodeId(item.clientKey);
        if (item.kind === "execution") {
          const created =
            await adminClient.authenticationManagement.addExecutionToFlow({
              flow: item.parentFlowAlias,
              provider: item.provider.id!,
            });
          if (!created?.id) {
            throw new Error(
              "addExecutionToFlow did not return an execution id.",
            );
          }
          pendingIdToServerId.set(pendingId, created.id);
        } else {
          await adminClient.authenticationManagement.addFlowToFlow({
            flow: item.parentFlowAlias,
            alias: item.flow.name,
            description: item.flow.description,
            provider: item.flow.provider,
            type: item.flow.type,
          });
          const rowsAfterSub =
            await adminClient.authenticationManagement.getExecutions({
              flow: item.parentFlowAlias,
            });
          const sid = findSubflowExecutionIdInFlatRows(
            rowsAfterSub,
            item.flow.name,
          );
          if (!sid) {
            throw new Error(
              "Could not resolve new sub-flow execution id after addFlowToFlow.",
            );
          }
          pendingIdToServerId.set(pendingId, sid);
        }
      }

      if (creationsQueue.length > 0) {
        const rowsAfterCreations =
          await adminClient.authenticationManagement.getExecutions({
            flow: flow.alias!,
          });
        const elMerged = new ExecutionList(rowsAfterCreations);
        serverListRef.current = elMerged;

        for (const item of creationsQueue) {
          const pendingId = pendingCreationNodeId(item.clientKey);
          const serverId = pendingIdToServerId.get(pendingId);
          if (!serverId) continue;
          const draftNode = findNodeById(draftWorking, pendingId);
          const serverNode = findNodeById(elMerged.expandableList, serverId);
          if (
            draftNode?.requirement &&
            serverNode &&
            serverNode.requirement !== draftNode.requirement
          ) {
            await adminClient.authenticationManagement.updateExecution(
              { flow: flow.alias! },
              toAdminUpdateExecutionPayload(serverNode, {
                requirement: draftNode.requirement,
              }) as never,
            );
          }

          const cfgVal = workingConfigDraft[pendingId];
          if (cfgVal != null && cfgVal !== "DELETE") {
            const cfg = cfgVal as AuthenticatorConfigRepresentation;
            await adminClient.authenticationManagement.createConfig({
              id: serverId,
              alias: cfg.alias!,
              config: cfg.config || {},
            });
          }
        }

        if (pendingIdToServerId.size > 0) {
          const remapped = remapPendingCreationServerIdsInTree(
            draftWorking,
            pendingIdToServerId,
          );
          const forPostCreateOrder = stripDraftForOrderSync(
            remapped,
            new Set(toDelete),
          );
          const reordered = await syncOrderToServer(forPostCreateOrder);
          if (!reordered) {
            refresh();
            return;
          }
        }
      }

      refresh();
      addAlert(t("updateFlowSuccess"), AlertVariant.success);
    } catch (error: unknown) {
      addError("updateFlowError", error);
    }
  };

  const discardDraft = () => {
    setConfigDraftState({});
    setPendingDeleteExecutionIds([]);
    setDirty(false);
    refresh();
  };

  /** Arrow buttons: draft order only; Save persists (server sync). */
  const handleMoveInDraft = (
    execution: ExpandableExecution,
    direction: "up" | "down",
  ) => {
    if (!draftExpandableList || !serverExecutionList || !flow?.alias) return;
    const root = draftExpandableList;
    if (!canMoveSibling(root, execution.id!, direction)) return;
    const next = deepCloneExpandableList(draftExpandableList);
    if (!moveSiblingInTree(next, execution.id!, direction)) return;
    setDraftExpandableList(next);
    setDirty(
      computeHasUnsavedChanges(
        next,
        serverExecutionList,
        pendingDeleteExecutionIds,
        configDraft,
        flow.alias,
      ),
    );
  };

  const updateDraftRequirement = (ex: ExpandableExecution) => {
    if (!draftExpandableList || !serverExecutionList || !flow?.alias) return;
    const next = deepCloneExpandableList(draftExpandableList);
    const node = findNodeById(next, ex.id!);
    if (node && ex.requirement) node.requirement = ex.requirement;
    setDraftExpandableList(next);
    setDirty(
      computeHasUnsavedChanges(
        next,
        serverExecutionList,
        pendingDeleteExecutionIds,
        configDraft,
        flow.alias,
      ),
    );
  };

  const enqueueAddExecution = useCallback(
    (
      parentFlowAlias: string,
      provider: AuthenticationProviderRepresentation,
    ) => {
      if (!flow?.alias) return;
      const clientKey = newPendingCreationClientKey();
      const creation = {
        kind: "execution" as const,
        clientKey,
        parentFlowAlias,
        provider,
      };
      const node = buildPendingExecutionExpandable(creation);
      let appended = false;
      setDraftExpandableList((prev) => {
        if (!prev) return prev;
        const next = deepCloneExpandableList(prev);
        if (!appendPendingNodeToDraftTree(next, flow.alias!, parentFlowAlias, node)) {
          return prev;
        }
        appended = true;
        return next;
      });
      if (appended) {
        setDirty(true);
      }
    },
    [flow?.alias],
  );

  const enqueueAddFlow = useCallback(
    (parentFlowAlias: string, subFlow: Flow) => {
      if (!flow?.alias) return;
      const clientKey = newPendingCreationClientKey();
      const creation = {
        kind: "subflow" as const,
        clientKey,
        parentFlowAlias,
        flow: subFlow,
      };
      const node = buildPendingSubflowExpandable(creation);
      let appended = false;
      setDraftExpandableList((prev) => {
        if (!prev) return prev;
        const next = deepCloneExpandableList(prev);
        if (!appendPendingNodeToDraftTree(next, flow.alias!, parentFlowAlias, node)) {
          return prev;
        }
        appended = true;
        return next;
      });
      if (appended) {
        setDirty(true);
      }
    },
    [flow?.alias],
  );

  const [toggleDeleteDialog, DeleteConfirm] = useConfirmDialog({
    titleKey: "flowDetails.deleteExecutionDraftTitle",
    titleOptions: {
      name: selectedExecution?.displayName,
      defaultValue: "Remove execution",
    },
    children: (
      <p>
        {t("flowDetails.deleteExecutionDraftHint", {
          name: selectedExecution?.displayName,
          defaultValue:
            "Mark {{name}} for removal. It stays visible until you Save; click the red trash again to restore.",
        })}
      </p>
    ),
    continueButtonLabel: "delete",
    continueButtonVariant: ButtonVariant.danger,
    onConfirm: () => {
      const row = selectedExecution;
      if (!row?.id || !draftExpandableList) return;
      const subtreeIds = collectAllExecutionIdsInSubtree(row);
      setConfigDraftState((prev) => {
        const next = { ...prev };
        for (const sid of subtreeIds) delete next[sid];
        return next;
      });
      setPendingDeleteExecutionIds((prev) =>
        prev.includes(row.id!) ? prev : [...prev, row.id!],
      );
      setDraftExpandableList((prev) => {
        if (!prev) return prev;
        const next = deepCloneExpandableList(prev);
        const node = findNodeById(next, row.id!);
        if (node) node.enhancedStagedDelete = true;
        return next;
      });
      setDirty(true);
    },
  });

  const handleExecutionDeleteRequest = useCallback(
    (row: ExpandableExecution) => {
      if (row.enhancedStagedDelete && row.id) {
        if (!draftExpandableList || !serverExecutionList || !flow?.alias) {
          return;
        }
        const nextPending = pendingDeleteExecutionIds.filter(
          (id) => id !== row.id,
        );
        const nextDraft = deepCloneExpandableList(draftExpandableList);
        const node = findNodeById(nextDraft, row.id!);
        if (node) node.enhancedStagedDelete = false;
        setPendingDeleteExecutionIds(nextPending);
        setDraftExpandableList(nextDraft);
        setDirty(
          computeHasUnsavedChanges(
            nextDraft,
            serverExecutionList,
            nextPending,
            configDraft,
            flow.alias,
          ),
        );
        return;
      }
      if (row.enhancedPendingCreation && row.id) {
        if (!draftExpandableList || !serverExecutionList || !flow?.alias) {
          return;
        }
        const nextDraft = removeExecutionNodeByIdFromTree(
          deepCloneExpandableList(draftExpandableList),
          row.id!,
        );
        setDraftExpandableList(nextDraft);
        setDirty(
          computeHasUnsavedChanges(
            nextDraft,
            serverExecutionList,
            pendingDeleteExecutionIds,
            configDraft,
            flow.alias,
          ),
        );
        return;
      }
      setSelectedExecution(row);
      toggleDeleteDialog();
    },
    [
      configDraft,
      draftExpandableList,
      flow?.alias,
      pendingDeleteExecutionIds,
      serverExecutionList,
      toggleDeleteDialog,
    ],
  );

  const [toggleDeleteFlow, DeleteFlowConfirm] = useConfirmDialog({
    titleKey: "deleteConfirmFlow",
    children: (
      <Trans i18nKey="deleteConfirmFlowMessage">
        {" "}
        <strong>{{ flow: flow?.alias || "" }}</strong>.
      </Trans>
    ),
    continueButtonLabel: "delete",
    continueButtonVariant: ButtonVariant.danger,
    onConfirm: async () => {
      try {
        await adminClient.authenticationManagement.deleteFlow({
          flowId: flow!.id!,
        });
        navigate(toAuthentication({ realm }));
        addAlert(t("deleteFlowSuccess"), AlertVariant.success);
      } catch (error: unknown) {
        addError("deleteFlowError", error);
      }
    },
  });

  const hasExecutions =
    (draftExpandableList?.length ?? 0) !== 0 ||
    (serverExecutionList?.expandableList.length ?? 0) !== 0;

  const rootFlowAliasForTree = flow?.alias;
  const flowTableRows =
    draftExpandableList &&
    serverExecutionList &&
    rootFlowAliasForTree ? (
      <>
        {draftExpandableList.map((execution) => (
          <Tbody key={execution.id}>
            <FlowRow
              builtIn={!!builtIn}
              rootForReorder={draftExpandableList}
              execution={execution}
              onRowClick={(ex) => {
                setDraftExpandableList((prev) => {
                  if (!prev) return prev;
                  const next = deepCloneExpandableList(prev);
                  const node = findNodeById(next, ex.id!);
                  if (node) node.isCollapsed = !node.isCollapsed;
                  return next;
                });
              }}
              onRequirementChange={updateDraftRequirement}
              onEditSubFlowMeta={updateDraftSubFlowMeta}
              onAddExecution={(row, type) =>
                enqueueAddExecution(row.displayName!, type)
              }
              onAddFlow={(row, sub) => enqueueAddFlow(row.displayName!, sub)}
              onDelete={handleExecutionDeleteRequest}
              onMoveInDraft={handleMoveInDraft}
              onReparentSubflow={
                !builtIn
                  ? (e: ExpandableExecution) => {
                      setReparentSubflow(e);
                    }
                  : undefined
              }
              rootFlowAlias={rootFlowAliasForTree}
              configReloadKey={key}
              serverExecutionListRoot={serverExecutionList.expandableList}
            />
          </Tbody>
        ))}
      </>
    ) : null;

  const dropdownItems = [
    ...(usedBy !== "DEFAULT"
      ? [
          <DropdownItem
            data-testid="set-as-default"
            key="default"
            onClick={toggleBindFlow}
          >
            {t("bindFlow")}
          </DropdownItem>,
        ]
      : []),
    <DropdownItem key="duplicate" onClick={() => setOpen(true)}>
      {t("duplicate")}
    </DropdownItem>,
    ...(!builtIn
      ? [
          <DropdownItem
            data-testid="edit-flow"
            key="edit"
            onClick={() => setEdit(true)}
          >
            {t("editInfo")}
          </DropdownItem>,
        ]
      : []),
    ...(!builtIn && !usedBy
      ? [
          <DropdownItem
            data-testid="delete-flow"
            key="delete"
            onClick={() => toggleDeleteFlow()}
          >
            {t("delete")}
          </DropdownItem>,
        ]
      : []),
  ];

  const editorCtxValue = useMemo(
    () => ({
      configDraft,
      setConfigDraft: setConfigDraftEntry,
    }),
    [configDraft, setConfigDraftEntry],
  );

  return (
    <FlowEditorContext.Provider value={editorCtxValue}>
      <AuthenticationProviderContextProvider>
        {bindFlowOpen && (
          <BindFlowDialog
            flowAlias={flow?.alias!}
            onClose={(used) => {
              toggleBindFlow();
              navigate(
                toFlow({
                  realm,
                  id: id!,
                  usedBy: used ? "DEFAULT" : "notInUse",
                  builtIn: builtIn ? "builtIn" : undefined,
                }),
              );
            }}
          />
        )}
        {open && flow && (
          <DuplicateFlowModal
            name={flow.alias!}
            description={flow.description!}
            toggleDialog={toggleOpen}
            onComplete={() => {
              refresh();
              setOpen(false);
            }}
          />
        )}
        {edit && (
          <EditFlowModal
            flow={flow!}
            toggleDialog={() => {
              setEdit(!edit);
              refresh();
            }}
          />
        )}
        <DeleteFlowConfirm />

        {flow?.alias && (
          <AuthFlowExportNestedModal
            isOpen={exportOpen}
            onClose={() => setExportOpen(false)}
            realm={realm}
            adminClient={adminClient}
            flowAlias={flow.alias}
            subflowAliasOptions={subflowAliasOptions}
            addAlert={addAlert}
            addError={addError}
            t={t}
          />
        )}
        <AuthFlowImportModal
          isOpen={importOpen}
          onClose={() => setImportOpen(false)}
          adminClient={adminClient}
          addAlert={addAlert}
          addError={addError}
          t={t}
          onImported={refresh}
          importAttachTargetAliases={
            flow?.alias
              ? [
                  flow.alias,
                  ...subflowAliasOptions.filter((a) => a !== flow.alias),
                ]
              : undefined
          }
        />
        {flow?.alias && (
          <SubflowReparentModal
            isOpen={!!reparentSubflow}
            onClose={() => setReparentSubflow(undefined)}
            t={t}
            rootFlowAlias={flow.alias}
            allSubflowAliases={subflowAliasOptions}
            subflow={reparentSubflow ?? null}
            onSave={performReparentSubflow}
          />
        )}

        <div className="ea-flow-details-sticky-header">
          <ViewHeader
            titleKey={flow?.alias || ""}
            badges={[
              { text: <Label>{t(`used.${usedBy}`)}</Label> },
              builtIn
                ? {
                    text: <BuildInLabel />,
                    id: "builtIn",
                  }
                : {},
              {
                text: <AuthFlowsUiDebugRevision />,
                id: "enhanced-authflows-ui-rev",
              },
            ]}
            dropdownItems={dropdownItems}
          />
          <div className="ea-flow-details-sticky-toolbar pf-v5-u-px-lg-on-lg pf-v5-u-px-md-on-md pf-v5-u-pt-md pf-v5-u-pb-md">
            {dirty && (
              <Alert
                className="pf-v5-u-mb-md"
                variant="warning"
                title={t("flowDetails.unsavedWarning", {
                  defaultValue:
                    "Unsaved changes (order, requirements, sub-flow name/description, config, staged removals and new rows). Save or cancel.",
                })}
              />
            )}
            {!builtIn && siblingRequirementMixConflict && (
              <Alert
                className="pf-v5-u-mb-md"
                variant={AlertVariant.danger}
                isInline
                title={t("flowDetails.requirementMixConflictBanner", {
                  defaultValue:
                    "Invalid requirement mix: at the same level, Keycloak drops ALTERNATIVE when any REQUIRED or CONDITIONAL step is present (condition authenticator rows are ignored, same as the server). Save stays disabled until this is resolved.",
                })}
              />
            )}
            {serverExecutionList && hasExecutions && (
              <Toolbar id="toolbar">
                <ToolbarContent>
                  <ToolbarItem>
                    <ToggleGroup>
                      <ToggleGroupItem
                        icon={<TableIcon />}
                        aria-label={t("tableView")}
                        buttonId="tableView"
                        isSelected={tableView}
                        onChange={() => setTableView(true)}
                      />
                      <ToggleGroupItem
                        icon={<DomainIcon />}
                        aria-label={t("diagramView")}
                        buttonId="diagramView"
                        isSelected={!tableView}
                        onChange={() => setTableView(false)}
                      />
                    </ToggleGroup>
                  </ToolbarItem>
                  <ToolbarItem>
                    <Button
                      data-testid="addStep"
                      variant="secondary"
                      onClick={() => setShowAddExecutionDialog(true)}
                    >
                      {t("addExecution")}
                    </Button>
                  </ToolbarItem>
                  <ToolbarItem>
                    <Button
                      data-testid="addSubFlow"
                      variant="secondary"
                      onClick={() => setShowSubFlowDialog(true)}
                    >
                      {t("addSubFlow")}
                    </Button>
                  </ToolbarItem>
                  {!builtIn && (
                    <>
                      <ToolbarItem>
                        {siblingRequirementMixConflict ? (
                          <Tooltip
                            content={t("flowDetails.saveBlockedRequirementMix", {
                              defaultValue:
                                "Cannot save: Keycloak ignores ALTERNATIVE steps when REQUIRED or CONDITIONAL steps exist at the same level (see server log). Adjust requirements or sub-flows.",
                            })}
                          >
                            <span className="pf-v5-u-display-inline-block">
                              <Button
                                variant="primary"
                                isDisabled={
                                  !dirty || siblingRequirementMixConflict
                                }
                                onClick={() => void saveDraftToServer()}
                              >
                                {t("save")}
                              </Button>
                            </span>
                          </Tooltip>
                        ) : (
                          <Button
                            variant="primary"
                            isDisabled={!dirty}
                            onClick={() => void saveDraftToServer()}
                          >
                            {t("save")}
                          </Button>
                        )}
                      </ToolbarItem>
                      <ToolbarItem>
                        <Button
                          variant="secondary"
                          isDisabled={!dirty}
                          onClick={discardDraft}
                        >
                          {t("cancel")}
                        </Button>
                      </ToolbarItem>
                      <ToolbarItem>
                        <Button
                          variant="secondary"
                          isDisabled={dirty}
                          onClick={() => setExportOpen(true)}
                        >
                          {t("flowDetails.exportSubflows", {
                            defaultValue: "Export (sub-flows)",
                          })}
                        </Button>
                      </ToolbarItem>
                      <ToolbarItem>
                        <Button
                          variant="secondary"
                          isDisabled={dirty}
                          onClick={() => setImportOpen(true)}
                        >
                          {t("flowDetails.importSubflows", {
                            defaultValue: "Import (sub-flows)",
                          })}
                        </Button>
                      </ToolbarItem>
                    </>
                  )}
                </ToolbarContent>
              </Toolbar>
            )}
          </div>
        </div>
        <PageSection variant="light" className="ea-flow-details-body">
          {serverExecutionList && hasExecutions && (
            <>
              <DeleteConfirm />
              {tableView && (
                <Table aria-label={t("flows")} isTreeTable>
                  <FlowHeader showReparentColumn={!builtIn} />
                  {flowTableRows}
                </Table>
              )}
              {flow && (
                <>
                  {showAddExecutionDialog && (
                    <AddStepModal
                      name={flow.alias!}
                      type={
                        flow.providerId === "client-flow" ? "client" : "basic"
                      }
                      onSelect={(type) => {
                        if (type) {
                          enqueueAddExecution(flow.alias!, type);
                        }
                        setShowAddExecutionDialog(false);
                      }}
                    />
                  )}
                  {showAddSubFlowDialog && (
                    <AddSubFlowModal
                      name={flow.alias!}
                      onCancel={() => setShowSubFlowDialog(false)}
                      onConfirm={(newFlow) => {
                        enqueueAddFlow(flow.alias!, newFlow);
                        setShowSubFlowDialog(false);
                      }}
                    />
                  )}
                </>
              )}
            </>
          )}
          {!tableView && serverExecutionList?.expandableList && (
            <FlowDiagram executionList={serverExecutionList} />
          )}
          {!draftExpandableList?.length &&
            flow &&
            !hasExecutions && (
              <EmptyExecutionState
                flow={flow}
                actionsDisabled={false}
                onAddExecution={(type) =>
                  enqueueAddExecution(flow.alias!, type)
                }
                onAddFlow={(newFlow) => enqueueAddFlow(flow.alias!, newFlow)}
              />
            )}
        </PageSection>
      </AuthenticationProviderContextProvider>
    </FlowEditorContext.Provider>
  );
}
