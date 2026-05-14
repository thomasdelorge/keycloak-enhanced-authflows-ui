/* JSON export: top-level root flow (full tree). */

import type KeycloakAdminClient from "@keycloak/keycloak-admin-client";
import {
  AlertVariant,
  Button,
  Form,
  FormGroup,
  MenuToggle,
  Modal,
  ModalVariant,
  Select,
  SelectList,
  SelectOption,
} from "@patternfly/react-core";
import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import { collectFlowExport, downloadJson } from "../auth-flow-io";
import { handleModalPrimaryEnter } from "./modal-enter-submit";

type AuthFlowExportRootModalProps = {
  isOpen: boolean;
  onClose: () => void;
  realm: string;
  adminClient: KeycloakAdminClient;
  rootFlowAliases: string[];
  addAlert: (message: string, variant: AlertVariant) => void;
  addError: (key: string, error: unknown) => void;
  t: TFunction;
};

export function AuthFlowExportRootModal({
  isOpen,
  onClose,
  realm,
  adminClient,
  rootFlowAliases,
  addAlert,
  addError,
  t,
}: AuthFlowExportRootModalProps) {
  const [exportAlias, setExportAlias] = useState<string>("");
  const [selectOpen, setSelectOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setExportAlias((prev) => {
      if (prev && rootFlowAliases.includes(prev)) return prev;
      return rootFlowAliases[0] ?? "";
    });
  }, [isOpen, rootFlowAliases]);

  const runExport = async () => {
    if (!exportAlias) return;
    try {
      const data = await collectFlowExport(adminClient, realm, exportAlias);
      downloadJson(`auth-flow-${exportAlias}-full.json`, data);
      onClose();
      addAlert(
        t("flowDetails.exportSuccess", { defaultValue: "Export created" }),
        AlertVariant.success,
      );
    } catch (e: unknown) {
      addError("updateFlowError", e);
    }
  };

  const exportRootFormId = "auth-flow-export-root-form";
  const exportRootPrimaryDisabled = !exportAlias;

  return (
    <Modal
      variant={ModalVariant.small}
      title={t("flowDetails.exportTitleRoot", {
        defaultValue: "Export a root flow",
      })}
      description={t("flowDetails.exportTitleRootHelp", {
        defaultValue:
          "Exports the full tree of the selected realm-level root flow. For a lone sub-flow, open the parent flow and export from that page.",
      })}
      isOpen={isOpen}
      onClose={onClose}
      onKeyDown={(e) =>
        handleModalPrimaryEnter(e, () => void runExport(), {
          disabled: selectOpen || exportRootPrimaryDisabled,
        })
      }
      actions={[
        <Button
          key="go"
          variant="primary"
          type="submit"
          form={exportRootFormId}
          isDisabled={exportRootPrimaryDisabled}
        >
          {t("flowDetails.exportDownload", { defaultValue: "Download JSON" })}
        </Button>,
        <Button key="cl" type="button" variant="link" onClick={onClose}>
          {t("cancel")}
        </Button>,
      ]}
    >
      <Form
        id={exportRootFormId}
        isHorizontal
        onSubmit={(e) => {
          e.preventDefault();
          if (exportRootPrimaryDisabled) return;
          void runExport();
        }}
      >
        <FormGroup
          label={t("flowDetails.exportRootPick", { defaultValue: "Root flow" })}
        >
          {rootFlowAliases.length === 0 ? (
            <span className="pf-v5-u-color-200">
              {t("flowDetails.exportRootEmpty", {
                defaultValue: "No flow to export.",
              })}
            </span>
          ) : (
            <Select
              isOpen={selectOpen}
              onOpenChange={(next) => setSelectOpen(next)}
              selected={exportAlias}
              onSelect={(_e, value) => {
                setExportAlias(String(value ?? ""));
                setSelectOpen(false);
              }}
              toggle={(toggleRef) => (
                <MenuToggle
                  ref={toggleRef}
                  aria-label={t("flowDetails.exportRootPick", {
                    defaultValue: "Root flow",
                  })}
                  onClick={() => setSelectOpen(!selectOpen)}
                  isExpanded={selectOpen}
                >
                  {exportAlias ||
                    t("flowDetails.pickSubflow", { defaultValue: "Select" })}
                </MenuToggle>
              )}
            >
              <SelectList>
                {rootFlowAliases.map((alias) => (
                  <SelectOption key={alias} value={alias}>
                    {alias}
                  </SelectOption>
                ))}
              </SelectList>
            </Select>
          )}
        </FormGroup>
      </Form>
    </Modal>
  );
}
