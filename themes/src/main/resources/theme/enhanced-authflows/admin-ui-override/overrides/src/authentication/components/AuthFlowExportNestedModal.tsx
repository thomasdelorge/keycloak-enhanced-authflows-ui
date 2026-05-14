/* JSON export: full tree or a sub-flow (from flow page). */

import type KeycloakAdminClient from "@keycloak/keycloak-admin-client";
import {
  AlertVariant,
  Button,
  Form,
  FormGroup,
  MenuToggle,
  Modal,
  ModalVariant,
  Radio,
  Select,
  SelectList,
  SelectOption,
} from "@patternfly/react-core";
import type { TFunction } from "i18next";
import { useState } from "react";
import { collectFlowExport, downloadJson } from "../auth-flow-io";
import { handleModalPrimaryEnter } from "./modal-enter-submit";

type AuthFlowExportNestedModalProps = {
  isOpen: boolean;
  onClose: () => void;
  realm: string;
  adminClient: KeycloakAdminClient;
  flowAlias: string;
  subflowAliasOptions: string[];
  addAlert: (message: string, variant: AlertVariant) => void;
  addError: (key: string, error: unknown) => void;
  t: TFunction;
};

export function AuthFlowExportNestedModal({
  isOpen,
  onClose,
  realm,
  adminClient,
  flowAlias,
  subflowAliasOptions,
  addAlert,
  addError,
  t,
}: AuthFlowExportNestedModalProps) {
  const [exportFullTree, setExportFullTree] = useState(true);
  const [exportSubAlias, setExportSubAlias] = useState<string>("");
  const [exportSubflowSelectOpen, setExportSubflowSelectOpen] = useState(false);

  const runExport = async () => {
    try {
      const data = await collectFlowExport(
        adminClient,
        realm,
        flowAlias,
        exportFullTree
          ? undefined
          : exportSubAlias
            ? { subFlowAliasOnly: exportSubAlias }
            : undefined,
      );
      downloadJson(
        `auth-flow-${flowAlias}-${exportFullTree ? "full" : exportSubAlias}.json`,
        data,
      );
      onClose();
      addAlert(
        t("flowDetails.exportSuccess", { defaultValue: "Export created" }),
        AlertVariant.success,
      );
    } catch (e: unknown) {
      addError("updateFlowError", e);
    }
  };

  const exportNestedFormId = "auth-flow-export-nested-form";
  const exportNestedPrimaryDisabled =
    !exportFullTree && (subflowAliasOptions.length === 0 || !exportSubAlias);

  return (
    <Modal
      variant={ModalVariant.small}
      title={t("flowDetails.exportTitleNested", {
        defaultValue: "Export this flow (sub-flow)",
      })}
      description={t("flowDetails.exportTitleNestedHelp", {
        defaultValue:
          "Export the displayed flow tree or one sub-flow as realm-shaped JSON (authenticationFlows and authenticatorConfig). Sub-flow-only export may include parentOfRootFlowAlias for metadata; on import you pick where to attach in the UI.",
      })}
      isOpen={isOpen}
      onClose={onClose}
      onKeyDown={(e) =>
        handleModalPrimaryEnter(e, () => void runExport(), {
          disabled: exportSubflowSelectOpen || exportNestedPrimaryDisabled,
        })
      }
      actions={[
        <Button
          key="go"
          variant="primary"
          type="submit"
          form={exportNestedFormId}
          isDisabled={exportNestedPrimaryDisabled}
        >
          {t("flowDetails.exportDownload", { defaultValue: "Download JSON" })}
        </Button>,
        <Button key="cl" type="button" variant="link" onClick={onClose}>
          {t("cancel")}
        </Button>,
      ]}
    >
      <Form
        id={exportNestedFormId}
        isHorizontal
        onSubmit={(e) => {
          e.preventDefault();
          if (exportNestedPrimaryDisabled) return;
          void runExport();
        }}
      >
        <FormGroup label={t("flowDetails.exportScope", { defaultValue: "Scope" })}>
          <Radio
            id="exp-full-n"
            name="exp-scope-n"
            isChecked={exportFullTree}
            onChange={() => {
              setExportFullTree(true);
              setExportSubflowSelectOpen(false);
            }}
            label={t("flowDetails.exportFull", { defaultValue: "Full flow tree" })}
          />
          <Radio
            id="exp-sub-n"
            name="exp-scope-n"
            isChecked={!exportFullTree}
            onChange={() => {
              setExportFullTree(false);
              setExportSubflowSelectOpen(false);
              setExportSubAlias((prev) => {
                if (prev && subflowAliasOptions.includes(prev)) return prev;
                return subflowAliasOptions[0] ?? "";
              });
            }}
            label={t("flowDetails.exportSubflowOnly", {
              defaultValue: "Single sub-flow (plus root metadata)",
            })}
          />
        </FormGroup>
        {!exportFullTree && (
          <FormGroup
            label={t("flowDetails.subflowAlias", { defaultValue: "Sub-flow" })}
          >
            {subflowAliasOptions.length === 0 ? (
              <span className="pf-v5-u-color-200">
                {t("flowDetails.noSubflowsInTree", {
                  defaultValue:
                    "No sub-flow in this tree. Add a sub-flow or choose full export.",
                })}
              </span>
            ) : (
              <Select
                isOpen={exportSubflowSelectOpen}
                onOpenChange={(next) => setExportSubflowSelectOpen(next)}
                selected={exportSubAlias}
                onSelect={(_e, value) => {
                  setExportSubAlias(String(value ?? ""));
                  setExportSubflowSelectOpen(false);
                }}
                toggle={(toggleRef) => (
                  <MenuToggle
                    ref={toggleRef}
                    aria-label={t("flowDetails.subflowAlias", {
                      defaultValue: "Sub-flow",
                    })}
                    onClick={() =>
                      setExportSubflowSelectOpen(!exportSubflowSelectOpen)
                    }
                    isExpanded={exportSubflowSelectOpen}
                  >
                    {exportSubAlias ||
                      t("flowDetails.pickSubflow", {
                        defaultValue: "Select a sub-flow",
                      })}
                  </MenuToggle>
                )}
              >
                <SelectList>
                  {subflowAliasOptions.map((alias) => (
                    <SelectOption key={alias} value={alias}>
                      {alias}
                    </SelectOption>
                  ))}
                </SelectList>
              </Select>
            )}
          </FormGroup>
        )}
      </Form>
    </Modal>
  );
}
