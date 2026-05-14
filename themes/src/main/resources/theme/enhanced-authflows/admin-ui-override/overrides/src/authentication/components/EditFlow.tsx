/* Sub-flow name/description: optional block when actionsDisabled (e.g. future gating). */

import {
  Button,
  ButtonVariant,
  Form,
  Modal,
  ModalVariant,
  Tooltip,
} from "@patternfly/react-core";
import { PencilAltIcon } from "@patternfly/react-icons";
import { useEffect } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { TextAreaControl, TextControl } from "@keycloak/keycloak-ui-shared";
import useToggle from "../../utils/useToggle";
import type { ExpandableExecution } from "../execution-model";
import { handleModalPrimaryEnter } from "./modal-enter-submit";

type EditFlowProps = {
  execution: ExpandableExecution;
  onRowChange: (execution: ExpandableExecution) => void;
  /** When true, block opening the edit modal. */
  actionsDisabled?: boolean;
  /** Draft name/description differs from baseline (Save pending). */
  subflowMetaDirty?: boolean;
};

type FormFields = Omit<ExpandableExecution, "executionList">;

export const EditFlow = ({
  execution,
  onRowChange,
  actionsDisabled = false,
  subflowMetaDirty = false,
}: EditFlowProps) => {
  const { t } = useTranslation();
  const form = useForm<FormFields>({
    mode: "onChange",
    defaultValues: execution,
  });
  const [show, toggle] = useToggle();

  useEffect(() => form.reset(execution), [execution]);

  const onSubmit = (formValues: FormFields) => {
    onRowChange({ ...execution, ...formValues });
    toggle();
  };

  const formId = `edit-flow-form-${execution.id}`;

  return (
    <>
      <Tooltip
        content={
          actionsDisabled
            ? t("flowDetails.actionsBlockedByDraft", {
                defaultValue:
                  "Save or cancel draft changes before editing this sub-flow.",
              })
            : t("edit")
        }
      >
        <Button
          variant="plain"
          className={
            subflowMetaDirty
              ? "keycloak__authentication__flow-row__edit-subflow--dirty"
              : undefined
          }
          data-testid={`${execution.id}-edit`}
          aria-label={t("edit")}
          isDisabled={!!actionsDisabled}
          onClick={() => {
            if (actionsDisabled) return;
            toggle();
          }}
        >
          <PencilAltIcon />
        </Button>
      </Tooltip>
      {show && (
        <Modal
          title={t("editFlow")}
          onClose={toggle}
          variant={ModalVariant.small}
          onKeyDown={(e) => {
            if (actionsDisabled) return;
            handleModalPrimaryEnter(
              e,
              () => {
                void form.handleSubmit(onSubmit)();
              },
              { disabled: !form.formState.isValid },
            );
          }}
          actions={[
            <Button
              key="confirm"
              data-testid="confirm"
              type="submit"
              form={formId}
              isDisabled={!form.formState.isValid}
            >
              {t("edit")}
            </Button>,
            <Button
              data-testid="cancel"
              key="cancel"
              type="button"
              variant={ButtonVariant.link}
              onClick={toggle}
            >
              {t("cancel")}
            </Button>,
          ]}
          isOpen
        >
          <Form
            id={formId}
            onSubmit={form.handleSubmit(onSubmit)}
            isHorizontal
          >
            <FormProvider {...form}>
              <TextControl
                name="displayName"
                label={t("name")}
                labelIcon={t("flowNameHelp")}
                rules={{ required: t("required") }}
              />
              <TextAreaControl
                name="description"
                label={t("description")}
                labelIcon={t("flowDescriptionHelp")}
                rules={{
                  maxLength: {
                    value: 255,
                    message: t("maxLength", { length: 255 }),
                  },
                }}
              />
            </FormProvider>
          </Form>
        </Modal>
      )}
    </>
  );
};
