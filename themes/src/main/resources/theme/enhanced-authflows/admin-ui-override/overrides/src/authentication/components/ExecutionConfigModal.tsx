import type AuthenticatorConfigInfoRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigInfoRepresentation";
import type AuthenticatorConfigRepresentation from "@keycloak/keycloak-admin-client/lib/defs/authenticatorConfigRepresentation";
import { TextControl, useAlerts, useFetch } from "@keycloak/keycloak-ui-shared";
import {
  AlertVariant,
  Button,
  ButtonVariant,
  Form,
  Modal,
  ModalVariant,
  Tooltip,
} from "@patternfly/react-core";
import { CogIcon, TrashIcon } from "@patternfly/react-icons";
import { useEffect, useMemo, useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useAdminClient } from "../../admin-client";
import { DynamicComponents } from "../../components/dynamic/DynamicComponents";
import { convertFormValuesToObject, convertToFormValues } from "../../util";
import {
  type ConfigDraftValue,
  useFlowEditorConfig,
} from "../flow-details-editor-context";
import { isPendingCreationId } from "../draft-pending-tree";
import type { ExpandableExecution } from "../execution-model";
import { handleModalPrimaryEnter } from "./modal-enter-submit";

type ExecutionConfigModalForm = {
  alias: string;
  config: { [index: string]: string };
};

type ExecutionConfigModalProps = {
  execution: ExpandableExecution;
};

export const ExecutionConfigModal = ({
  execution,
}: ExecutionConfigModalProps) => {
  const { adminClient } = useAdminClient();
  const editorCtx = useFlowEditorConfig();

  const { t } = useTranslation();
  const { addAlert, addError } = useAlerts();

  const [show, setShow] = useState(false);
  const [config, setConfig] = useState<AuthenticatorConfigRepresentation>();
  const [configDescription, setConfigDescription] =
    useState<AuthenticatorConfigInfoRepresentation>();

  const form = useForm<ExecutionConfigModalForm>();
  const { setValue, handleSubmit } = form;

  const draftOverride: ConfigDraftValue | undefined =
    editorCtx?.configDraft[execution.id!];

  const defaultConfigProperties = execution.authenticationFlow
    ? []
    : [
        {
          helpText: t("authenticatorRefConfig.value.help"),
          label: t("authenticatorRefConfig.value.label"),
          name: "default.reference.value",
          readOnly: false,
          secret: false,
          type: "String",
        },
        {
          helpText: t("authenticatorRefConfig.maxAge.help"),
          label: t("authenticatorRefConfig.maxAge.label"),
          name: "default.reference.maxAge",
          readOnly: false,
          secret: false,
          type: "String",
        },
      ];

  const setupForm = (cfg?: AuthenticatorConfigRepresentation) => {
    const base = cfg ?? {};
    // `convertToFormValues` uses `Object.keys(config)`; API may omit `config` or send null/undefined.
    convertToFormValues(
      { ...base, config: base.config ?? {} },
      setValue,
    );
  };

  useFetch(
    async () => {
      let cfg: AuthenticatorConfigRepresentation | undefined;

      const pendingRow = isPendingCreationId(execution.id);
      const useProviderSchema =
        !execution.authenticationFlow &&
        (execution.configurable || pendingRow) &&
        !!execution.providerId;

      const cd = useProviderSchema
        ? await adminClient.authenticationManagement.getConfigDescription({
            providerId: execution.providerId!,
          })
        : {
            name: execution.displayName ?? "",
            properties: [] as AuthenticatorConfigInfoRepresentation["properties"],
          };

      if (execution.authenticationConfig) {
        cfg = await adminClient.authenticationManagement.getConfig({
          id: execution.authenticationConfig,
        });
      }

      cd.properties = [...defaultConfigProperties!, ...cd.properties!];

      return { configDescription: cd, config: cfg };
    },
    ({ configDescription, config: fetched }) => {
      setConfigDescription(configDescription);
      setConfig(fetched);
    },
    [execution.id, execution.authenticationConfig, execution.providerId],
  );

  const effectiveConfig = useMemo((): AuthenticatorConfigRepresentation | undefined => {
    if (draftOverride === "DELETE") {
      return undefined;
    }
    if (draftOverride != null) {
      return draftOverride;
    }
    return config;
  }, [draftOverride, config]);

  const cogDraftClass = useMemo(() => {
    if (!editorCtx) return undefined;
    if (draftOverride === "DELETE") {
      return "keycloak__authentication__flow-row__cog--danger";
    }
    if (draftOverride != null && typeof draftOverride === "object") {
      return execution.authenticationConfig
        ? "keycloak__authentication__flow-row__cog--warning"
        : "keycloak__authentication__flow-row__cog--success";
    }
    return undefined;
  }, [editorCtx, draftOverride, execution.authenticationConfig]);

  const settingsTooltip = useMemo(() => {
    if (!editorCtx) return t("settings");
    if (draftOverride === "DELETE") {
      return t("flowDetails.configDraftCogDelete", {
        defaultValue: "Config removal pending until Save.",
      });
    }
    if (draftOverride != null && typeof draftOverride === "object") {
      return execution.authenticationConfig
        ? t("flowDetails.configDraftCogUpdate", {
            defaultValue: "Config changes pending until Save.",
          })
        : t("flowDetails.configDraftCogCreate", {
            defaultValue: "New config pending until Save.",
          });
    }
    return t("settings");
  }, [editorCtx, draftOverride, execution.authenticationConfig, t]);

  useEffect(() => {
    if (effectiveConfig) setupForm(effectiveConfig);
  }, [effectiveConfig, show]);

  const save = async (saved: ExecutionConfigModalForm) => {
    const changedConfig = convertFormValuesToObject(saved);
    const configPayload = changedConfig.config ?? {};
    if (editorCtx) {
      const next: AuthenticatorConfigRepresentation = effectiveConfig?.id
        ? {
            id: effectiveConfig.id,
            alias: changedConfig.alias ?? effectiveConfig.alias,
            config: configPayload,
          }
        : {
            id: execution.id!,
            alias: changedConfig.alias,
            config: configPayload,
          };
      editorCtx.setConfigDraft(execution.id!, next);
      setShow(false);
      return;
    }

    try {
      if (config) {
        const newConfig = {
          id: config.id,
          alias: config.alias,
          config: configPayload,
        };
        await adminClient.authenticationManagement.updateConfig(newConfig);
        setConfig({ ...newConfig });
      } else {
        const newConfig = {
          id: execution.id!,
          alias: changedConfig.alias,
          config: configPayload,
        };
        const { id } =
          await adminClient.authenticationManagement.createConfig(newConfig);
        setConfig({ ...configPayload, id, alias: newConfig.alias });
      }
      addAlert(t("configSaveSuccess"), AlertVariant.success);
      setShow(false);
    } catch (error) {
      addError("configSaveError", error);
    }
  };

  const formId = `execution-config-form-${execution.id}`;

  const clearConfig = async () => {
    if (editorCtx) {
      editorCtx.setConfigDraft(execution.id!, "DELETE");
      setShow(false);
      return;
    }
    if (!config?.id) return;
    try {
      await adminClient.authenticationManagement.delConfig({
        id: config.id,
      });
      setConfig(undefined);
      setShow(false);
    } catch (error) {
      addError("configSaveError", error);
    }
  };

  return (
    <>
      <Tooltip content={settingsTooltip}>
        <Button
          variant="plain"
          aria-label={settingsTooltip}
          onClick={() => setShow(true)}
        >
          <CogIcon className={cogDraftClass} />
        </Button>
      </Tooltip>
      {configDescription && (
        <Modal
          variant={ModalVariant.small}
          isOpen={show}
          title={t("executionConfig", { name: configDescription.name })}
          onClose={() => setShow(false)}
          onKeyDown={(e) =>
            handleModalPrimaryEnter(e, () => {
              void handleSubmit(save)();
            })
          }
          actions={[
            <Button
              key="save"
              data-testid="save"
              variant="primary"
              type="submit"
              form={formId}
            >
              {editorCtx ? t("applyLocal", { defaultValue: "Apply" }) : t("save")}
            </Button>,
            <Button
              key="cancel"
              data-testid="cancel"
              type="button"
              variant={ButtonVariant.link}
              onClick={() => {
                setShow(false);
              }}
            >
              {t("cancel")}
            </Button>,
            ...(effectiveConfig?.id || editorCtx
              ? [
                  <Button
                    key="clear"
                    className="pf-v5-u-ml-4xl"
                    data-testid="clear"
                    type="button"
                    variant={ButtonVariant.link}
                    onClick={clearConfig}
                  >
                    {t("clear")} <TrashIcon />
                  </Button>,
                ]
              : []),
          ]}
        >
          <Form id={formId} onSubmit={handleSubmit(save)}>
            <FormProvider {...form}>
              <TextControl
                name="alias"
                label={t("alias")}
                labelIcon={t("authenticationAliasHelp")}
                rules={{ required: t("required") }}
                isDisabled={!!effectiveConfig?.id && !editorCtx}
              />
              <DynamicComponents
                stringify
                properties={configDescription.properties || []}
              />
            </FormProvider>
          </Form>
        </Modal>
      )}
    </>
  );
};
