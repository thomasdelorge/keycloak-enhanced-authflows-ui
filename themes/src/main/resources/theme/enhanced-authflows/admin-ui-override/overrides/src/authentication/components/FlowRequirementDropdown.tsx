import {
  MenuToggle,
  Select,
  SelectList,
  SelectOption,
  Tooltip,
} from "@patternfly/react-core";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { ExpandableExecution } from "../execution-model";

type FlowRequirementDropdownProps = {
  flow: ExpandableExecution;
  onChange: (flow: ExpandableExecution) => void;
  /** Same processed sibling list mixes ALTERNATIVE with REQUIRED or CONDITIONAL (Keycloak runtime warning). */
  siblingAlternativeRequiredConflict?: boolean;
  /** Draft requirement differs from server baseline (warning styling until Save). */
  requirementDirty?: boolean;
};

export const FlowRequirementDropdown = ({
  flow,
  onChange,
  siblingAlternativeRequiredConflict = false,
  requirementDirty = false,
}: FlowRequirementDropdownProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const requirementLocked = !!flow.enhancedStagedDelete;

  const lockTooltip = t("flowDetails.requirementLockedStagedDelete", {
    defaultValue: "This row is marked for removal on Save.",
  });

  const toggleStatus = siblingAlternativeRequiredConflict
    ? "danger"
    : requirementDirty
      ? "warning"
      : undefined;

  const body =
    flow.requirementChoices && flow.requirementChoices.length > 1 ? (
      <Select
        onOpenChange={(isOpen) => setOpen(isOpen)}
        onSelect={(_event, value) => {
          flow.requirement = value?.toString();
          onChange(flow);
          setOpen(false);
        }}
        selected={flow.requirement}
        isOpen={open}
        toggle={(ref) => (
          <MenuToggle
            className="keycloak__authentication__requirement-dropdown"
            ref={ref}
            onClick={() => setOpen(!open)}
            isExpanded={open}
            isDisabled={requirementLocked}
            status={toggleStatus}
          >
            {t(`requirements.${flow.requirement}`)}
          </MenuToggle>
        )}
      >
        <SelectList>
          {flow.requirementChoices.map((option, index) => (
            <SelectOption key={index} value={option}>
              {t(`requirements.${option}`)}
            </SelectOption>
          ))}
        </SelectList>
      </Select>
    ) : (
      <span
        className={
          siblingAlternativeRequiredConflict
            ? "pf-v5-u-color-status-danger"
            : requirementDirty
              ? "pf-v5-u-color-status-warning"
              : undefined
        }
      >
        {t(`requirements.${flow.requirement}`)}
      </span>
    );

  if (requirementLocked) {
    return (
      <Tooltip content={lockTooltip}>
        <span className="pf-v5-u-display-inline-block">{body}</span>
      </Tooltip>
    );
  }

  return <>{body}</>;
};
