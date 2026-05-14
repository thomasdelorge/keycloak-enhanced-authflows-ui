/* Reparent a sub-flow under another parent (root or sub-flow). */

import {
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
import { useEffect, useMemo, useState } from "react";
import type { ExpandableExecution } from "../execution-model";
import { collectDescendantSubflowAliases } from "../flow-sibling-nav";
import { handleModalPrimaryEnter } from "./modal-enter-submit";

type SubflowReparentModalProps = {
  isOpen: boolean;
  onClose: () => void;
  t: TFunction;
  /** Page root flow alias (top-level parent). */
  rootFlowAlias: string;
  /** All sub-flow aliases in the current flow (including the one moved). */
  allSubflowAliases: string[];
  subflow: ExpandableExecution | null;
  onSave: (targetParentFlowAlias: string) => void | Promise<void>;
};

export function SubflowReparentModal({
  isOpen,
  onClose,
  t,
  rootFlowAlias,
  allSubflowAliases,
  subflow,
  onSave,
}: SubflowReparentModalProps) {
  const [target, setTarget] = useState(rootFlowAlias);
  const [openSel, setOpenSel] = useState(false);
  const [saving, setSaving] = useState(false);

  const excluded = useMemo(() => {
    if (!subflow?.displayName) return new Set<string>();
    const s = new Set<string>([subflow.displayName]);
    for (const a of collectDescendantSubflowAliases(subflow)) s.add(a);
    return s;
  }, [subflow]);

  const options = useMemo(() => {
    const o: { value: string; label: string }[] = [
      {
        value: rootFlowAlias,
        label: t("flowDetails.reparentTargetRoot", {
          defaultValue: "Flow root ({{alias}})",
          alias: rootFlowAlias,
        }),
      },
    ];
    for (const a of allSubflowAliases) {
      if (a === rootFlowAlias) continue;
      if (excluded.has(a)) continue;
      o.push({ value: a, label: a });
    }
    return o;
  }, [allSubflowAliases, excluded, rootFlowAlias, t]);

  useEffect(() => {
    if (!isOpen || !subflow) return;
    setTarget(rootFlowAlias);
    setOpenSel(false);
  }, [isOpen, subflow?.id, rootFlowAlias]);

  const title = subflow?.displayName ?? "";
  const formId = "subflow-reparent-modal-form";
  const primaryDisabled = !subflow || saving;

  const runSave = () => {
    if (!subflow || saving) return;
    setSaving(true);
    void Promise.resolve(onSave(target))
      .catch(() => {})
      .finally(() => setSaving(false));
  };

  return (
    <Modal
      variant={ModalVariant.small}
      title={t("flowDetails.reparentSubflowTitle", {
        defaultValue: "Change sub-flow parent",
      })}
      description={title}
      isOpen={isOpen}
      onClose={onClose}
      onKeyDown={(e) =>
        handleModalPrimaryEnter(e, runSave, {
          disabled: openSel || saving || !subflow,
        })
      }
      actions={[
        <Button
          key="save"
          variant="primary"
          type="submit"
          form={formId}
          isLoading={saving}
          isDisabled={primaryDisabled}
        >
          {t("save")}
        </Button>,
        <Button
          key="cancel"
          type="button"
          variant="link"
          onClick={onClose}
          isDisabled={saving}
        >
          {t("cancel")}
        </Button>,
      ]}
    >
      <Form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          runSave();
        }}
      >
        <FormGroup
          label={t("flowDetails.reparentSubflowParentLabel", {
            defaultValue: "New parent flow",
          })}
        >
          <Select
            isOpen={openSel}
            onOpenChange={setOpenSel}
            selected={target}
            onSelect={(_e, v) => {
              setTarget(String(v ?? ""));
              setOpenSel(false);
            }}
            toggle={(toggleRef) => (
              <MenuToggle
                ref={toggleRef}
                onClick={() => setOpenSel(!openSel)}
                isExpanded={openSel}
                aria-label={t("flowDetails.reparentSubflowParentLabel", {
                  defaultValue: "New parent flow",
                })}
              >
                {options.find((o) => o.value === target)?.label ?? target}
              </MenuToggle>
            )}
          >
            <SelectList>
              {options.map((o) => (
                <SelectOption key={o.value} value={o.value}>
                  {o.label}
                </SelectOption>
              ))}
            </SelectList>
          </Select>
          <p className="pf-v5-u-font-size-sm pf-v5-u-color-200 pf-v5-u-mt-sm">
            {t("flowDetails.reparentSubflowHelp", {
              defaultValue:
                "Descendants of this sub-flow cannot be chosen as parent (prevents cycles).",
            })}
          </p>
        </FormGroup>
      </Form>
    </Modal>
  );
}
