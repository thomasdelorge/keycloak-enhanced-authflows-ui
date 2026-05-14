/* Import JSON bundle (root or sub-flow), shared modal. */

import type KeycloakAdminClient from "@keycloak/keycloak-admin-client";
import {
  AlertVariant,
  Button,
  Checkbox,
  Form,
  FormGroup,
  MenuToggle,
  Modal,
  ModalVariant,
  Radio,
  Select,
  SelectList,
  SelectOption,
  TextInput,
} from "@patternfly/react-core";
import type { TFunction } from "i18next";
import { useEffect, useMemo, useState } from "react";
import {
  enrichAuthFlowBundle,
  collectAllRealmAuthenticationFlowAliases,
  expandRootImportSelection,
  getDescendantAliasesInBundle,
  getSubflowOnlyImportBlocker,
  listExecutionStepLabelsForFlow,
  listFlowAliasesFromExport,
  listRealmExportRootFlowAliasesForUi,
  parseAuthFlowImportJson,
  type AuthFlowBundleV1,
} from "../auth-flow-io";
import { applyAuthFlowImport, buildAliasMap } from "../auth-flow-import-apply";

type AuthFlowImportModalProps = {
  isOpen: boolean;
  onClose: () => void;
  adminClient: KeycloakAdminClient;
  addAlert: (message: string, variant: AlertVariant) => void;
  addError: (key: string, error: unknown) => void;
  t: TFunction;
  onImported: () => void;
  /**
   * Flow detail page: allowed attach targets (current root + sub-flows).
   * If set, replaces free-text parent field with a Select.
   */
  importAttachTargetAliases?: string[];
};

export function AuthFlowImportModal({
  isOpen,
  onClose,
  adminClient,
  addAlert,
  addError,
  t,
  onImported,
  importAttachTargetAliases,
}: AuthFlowImportModalProps) {
  const [importBundle, setImportBundle] = useState<AuthFlowBundleV1 | null>(
    null,
  );
  const [importSelected, setImportSelected] = useState<Set<string>>(
    () => new Set(),
  );
  const [importPrefix, setImportPrefix] = useState("");
  const [importConflict, setImportConflict] = useState<"skip" | "suffix">(
    "skip",
  );
  const [importConflictSuffix, setImportConflictSuffix] = useState("_new");
  const [importRunning, setImportRunning] = useState(false);
  const [importAliasRenames, setImportAliasRenames] = useState<
    Record<string, string>
  >({});
  const [realmFlowAliases, setRealmFlowAliases] = useState<Set<string>>(
    () => new Set(),
  );
  const [attachParentOverride, setAttachParentOverride] = useState("");
  const [attachNestTarget, setAttachNestTarget] = useState("");
  const [attachNestSelectOpen, setAttachNestSelectOpen] = useState(false);
  const [realmListPlacement, setRealmListPlacement] = useState<
    "top-level" | "under-parent"
  >("top-level");
  const [realmListParentPick, setRealmListParentPick] = useState("");
  const [realmListParentSelectOpen, setRealmListParentSelectOpen] =
    useState(false);

  const allImportableAliases = useMemo(
    () => (importBundle ? listFlowAliasesFromExport(importBundle) : []),
    [importBundle],
  );

  const rootAliasesForImportUi = useMemo(
    () => (importBundle ? listRealmExportRootFlowAliasesForUi(importBundle) : []),
    [importBundle],
  );

  const sortedRealmFlowAliases = useMemo(
    () => [...realmFlowAliases].sort((a, b) => a.localeCompare(b)),
    [realmFlowAliases],
  );

  const allowFlowPageAttachRedirect =
    !!importAttachTargetAliases?.length &&
    !!importBundle &&
    (!!importBundle.parentOfRootFlowAlias ||
      importSelected.size < allImportableAliases.length);

  const aliasOverridesMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const [k, v] of Object.entries(importAliasRenames)) {
      const trimmed = String(v).trim();
      if (trimmed) m.set(k, trimmed);
    }
    return m;
  }, [importAliasRenames]);

  const previewAliasMap = useMemo(() => {
    if (!importBundle) return null;
    return buildAliasMap(importBundle, realmFlowAliases, {
      selectedFlowAliases: importSelected,
      aliasPrefix: importPrefix,
      onConflict: importConflict,
      conflictSuffix:
        importConflict === "suffix"
          ? importConflictSuffix.trim() || "_new"
          : undefined,
      aliasTargetOverrides:
        aliasOverridesMap.size > 0 ? aliasOverridesMap : undefined,
    });
  }, [
    importBundle,
    realmFlowAliases,
    importSelected,
    importPrefix,
    importConflict,
    importConflictSuffix,
    aliasOverridesMap,
  ]);

  const duplicateTargetAliases = useMemo(() => {
    const dups = new Set<string>();
    const byTarget = new Map<string, string[]>();
    if (previewAliasMap) {
      for (const a of importSelected) {
        const dst = previewAliasMap.get(a);
        if (!dst) continue;
        const arr = byTarget.get(dst) ?? [];
        arr.push(a);
        byTarget.set(dst, arr);
      }
    }
    for (const arr of byTarget.values()) {
      if (arr.length > 1) for (const s of arr) dups.add(s);
    }
    const byManual = new Map<string, string[]>();
    for (const a of importSelected) {
      const raw = importAliasRenames[a]?.trim();
      if (!raw) continue;
      const arr = byManual.get(raw) ?? [];
      arr.push(a);
      byManual.set(raw, arr);
    }
    for (const arr of byManual.values()) {
      if (arr.length > 1) for (const s of arr) dups.add(s);
    }
    return dups;
  }, [previewAliasMap, importSelected, importAliasRenames]);

  const defaultImportTarget = (alias: string) =>
    `${importPrefix}${alias}`;
  useEffect(() => {
    if (!importBundle) {
      setRealmFlowAliases(new Set());
      setAttachParentOverride("");
      setAttachNestTarget("");
      setRealmListPlacement("top-level");
      setRealmListParentPick("");
      return;
    }
    setAttachParentOverride("");
    const first = importAttachTargetAliases?.[0];
    setAttachNestTarget(first ?? "");
    let cancelled = false;
    void collectAllRealmAuthenticationFlowAliases(adminClient).then((aliases) => {
      if (cancelled) return;
      setRealmFlowAliases(aliases);
    });
    return () => {
      cancelled = true;
    };
  }, [importBundle, importAttachTargetAliases, adminClient]);

  const reset = () => {
    setImportBundle(null);
    setImportSelected(new Set());
    setImportPrefix("");
    setImportConflict("skip");
    setImportConflictSuffix("_new");
    setImportRunning(false);
    setImportAliasRenames({});
    setRealmFlowAliases(new Set());
    setAttachParentOverride("");
    setAttachNestTarget(importAttachTargetAliases?.[0] ?? "");
    setAttachNestSelectOpen(false);
    setRealmListPlacement("top-level");
    setRealmListParentPick("");
    setRealmListParentSelectOpen(false);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const onImportFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      void (async () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          const bundle = await enrichAuthFlowBundle(
            adminClient,
            parseAuthFlowImportJson(parsed),
          );
          const blocker = getSubflowOnlyImportBlocker(bundle);
          if (blocker) {
            addError("updateFlowError", new Error(blocker));
            return;
          }
          setImportBundle(bundle);
          setImportSelected(
            expandRootImportSelection(
              bundle,
              new Set(listRealmExportRootFlowAliasesForUi(bundle)),
            ),
          );
          setImportAliasRenames({});
        } catch (e: unknown) {
          setImportBundle(null);
          addError("updateFlowError", e);
        }
      })();
    };
    reader.readAsText(file);
  };

  const runImport = async () => {
    if (!importBundle) return;
    const trimmedParent = allowFlowPageAttachRedirect
      ? attachNestTarget.trim()
      : attachParentOverride.trim();
    if (
      !importAttachTargetAliases?.length &&
      realmListPlacement === "under-parent"
    ) {
      const p = realmListParentPick.trim();
      if (!p) {
        addError(
          "updateFlowError",
          new Error(
            t("flowDetails.importRealmParentRequired", {
              defaultValue:
                "Choose an existing realm flow under which imported roots will be attached.",
            }),
          ),
        );
        return;
      }
      if (!realmFlowAliases.has(p)) {
        addError(
          "updateFlowError",
          new Error(
            t("flowDetails.importParentNotOnRealm", {
              defaultValue: `Parent flow "${p}" not found on this realm.`,
              parent: p,
            }),
          ),
        );
        return;
      }
    }
    if (allowFlowPageAttachRedirect && !trimmedParent) {
      addError(
        "updateFlowError",
        new Error(
          t("flowDetails.importNestParentRequired", {
            defaultValue: "Choose the realm flow to attach the import under.",
          }),
        ),
      );
      return;
    }
    if (trimmedParent && !realmFlowAliases.has(trimmedParent)) {
      addError(
        "updateFlowError",
        new Error(
          t("flowDetails.importParentNotOnRealm", {
            defaultValue: `Parent flow "${trimmedParent}" not found on this realm.`,
            parent: trimmedParent,
          }),
        ),
      );
      return;
    }
    if (previewAliasMap) {
      for (const a of importSelected) {
        if (!previewAliasMap.has(a)) {
          addError(
            "updateFlowError",
            new Error(
              t("flowDetails.importAliasConflict", {
                defaultValue:
                  "Cannot create alias on this realm (already taken or invalid). Fix rename for: {{alias}}",
                alias: a,
              }),
            ),
          );
          return;
        }
        if (duplicateTargetAliases.has(a)) {
          addError(
            "updateFlowError",
            new Error(
              t("flowDetails.importAliasDuplicateTargets", {
                defaultValue:
                  "Several selected flows map to the same target alias  adjust renames.",
              }),
            ),
          );
          return;
        }
      }
    }
    setImportRunning(true);
    try {
      const createRootsUnderRealmParent =
        importAttachTargetAliases?.length && trimmedParent
          ? trimmedParent
          : realmListPlacement === "under-parent"
            ? realmListParentPick.trim()
            : undefined;
      const res = await applyAuthFlowImport(adminClient, importBundle, {
        selectedFlowAliases: importSelected,
        aliasPrefix: importPrefix,
        onConflict: importConflict,
        conflictSuffix:
          importConflict === "suffix"
            ? importConflictSuffix.trim() || "_new"
            : undefined,
        aliasTargetOverrides:
          aliasOverridesMap.size > 0 ? aliasOverridesMap : undefined,
        attachParentRealmAliasOverride: trimmedParent || undefined,
        attachTargetFromFlowDetails: allowFlowPageAttachRedirect,
        createRootsUnderRealmParent,
      });
      handleClose();
      addAlert(
        t("flowDetails.importDone", {
          defaultValue: `Import finished. Created: ${res.createdAliases.join(", ") || "none"}`,
        }),
        AlertVariant.success,
      );
      if (res.orderWarnings.length > 0) {
        addAlert(
          t("flowDetails.importOrderWarnings", {
            defaultValue: `Order sync: ${res.orderWarnings.join(" ")}`,
          }),
          AlertVariant.warning,
        );
      }
      onImported();
    } catch (e: unknown) {
      addError("updateFlowError", e);
    } finally {
      setImportRunning(false);
    }
  };

  const importFormId = "auth-flow-import-modal-form";
  const importPrimaryDisabled =
    !importBundle || importSelected.size === 0 || importRunning;

  return (
    <Modal
      variant={ModalVariant.large}
      title={t("flowDetails.importTitle", {
        defaultValue: "Import authentication flows",
      })}
      isOpen={isOpen}
      onClose={handleClose}
      actions={[
        <Button
          key="imp"
          variant="primary"
          type="submit"
          form={importFormId}
          isLoading={importRunning}
          isDisabled={importPrimaryDisabled}
        >
          {t("flowDetails.importRun", { defaultValue: "Import selected" })}
        </Button>,
        <Button key="cl" type="button" variant="link" onClick={handleClose}>
          {t("cancel")}
        </Button>,
      ]}
    >
      <Form
        id={importFormId}
        isHorizontal
        onSubmit={(e) => {
          e.preventDefault();
          if (importPrimaryDisabled) return;
          void runImport();
        }}
      >
        <FormGroup label={t("flowDetails.importFile", { defaultValue: "JSON file" })}>
          <input
            type="file"
            accept="application/json,.json"
            onChange={(e) => onImportFile(e.target.files?.[0])}
          />
        </FormGroup>
        {importBundle && (
          <>
            <FormGroup
              label={t("flowDetails.importPrefix", { defaultValue: "Alias prefix" })}
            >
              <TextInput
                value={importPrefix}
                onChange={(_e, v) => setImportPrefix(v)}
                aria-label="prefix"
              />
            </FormGroup>
            {!importAttachTargetAliases?.length ? (
              <FormGroup
                label={t("flowDetails.importWhereOnRealm", {
                  defaultValue: "Where to create imported flows",
                })}
              >
                <Radio
                  id="imp-place-root"
                  name="imp-place"
                  isChecked={realmListPlacement === "top-level"}
                  onChange={() => setRealmListPlacement("top-level")}
                  label={t("flowDetails.importAsRealmRoots", {
                    defaultValue: "As new top-level flows on this realm",
                  })}
                />
                <Radio
                  id="imp-place-nested"
                  name="imp-place"
                  isChecked={realmListPlacement === "under-parent"}
                  onChange={() => setRealmListPlacement("under-parent")}
                  label={t("flowDetails.importUnderExistingRoot", {
                    defaultValue: "As sub-flows of an existing realm flow",
                  })}
                />
                {realmListPlacement === "under-parent" ? (
                  <div className="pf-v5-u-mt-md">
                    <Select
                      isOpen={realmListParentSelectOpen}
                      onOpenChange={(next) =>
                        setRealmListParentSelectOpen(next)
                      }
                      selected={realmListParentPick}
                      onSelect={(_e, value) => {
                        setRealmListParentPick(String(value ?? ""));
                        setRealmListParentSelectOpen(false);
                      }}
                      toggle={(toggleRef) => (
                        <MenuToggle
                          ref={toggleRef}
                          aria-label={t("flowDetails.importPickRealmParent", {
                            defaultValue: "Existing realm flow",
                          })}
                          onClick={() =>
                            setRealmListParentSelectOpen(
                              !realmListParentSelectOpen,
                            )
                          }
                          isExpanded={realmListParentSelectOpen}
                        >
                          {realmListParentPick ||
                            t("flowDetails.pickSubflow", {
                              defaultValue: "Select",
                            })}
                        </MenuToggle>
                      )}
                    >
                      <SelectList>
                        {sortedRealmFlowAliases.map((alias) => (
                          <SelectOption key={alias} value={alias}>
                            {alias}
                          </SelectOption>
                        ))}
                      </SelectList>
                    </Select>
                  </div>
                ) : null}
                <p className="pf-v5-u-font-size-sm pf-v5-u-color-200 pf-v5-u-mt-sm">
                  {t("flowDetails.importWhereOnRealmHelp", {
                    defaultValue:
                      "You can export a root flow from another realm and attach it here under an existing flow, or create new top-level flows.",
                  })}
                </p>
              </FormGroup>
            ) : null}
            {allowFlowPageAttachRedirect && importAttachTargetAliases?.length ? (
              <FormGroup
                label={t("flowDetails.importNestUnderFlow", {
                  defaultValue: "Attach import under",
                })}
              >
                <Select
                  isOpen={attachNestSelectOpen}
                  onOpenChange={(next) => setAttachNestSelectOpen(next)}
                  selected={attachNestTarget}
                  onSelect={(_e, value) => {
                    setAttachNestTarget(String(value ?? ""));
                    setAttachNestSelectOpen(false);
                  }}
                  toggle={(toggleRef) => (
                    <MenuToggle
                      ref={toggleRef}
                      aria-label={t("flowDetails.importNestUnderFlow", {
                        defaultValue: "Attach import under",
                      })}
                      onClick={() => setAttachNestSelectOpen(!attachNestSelectOpen)}
                      isExpanded={attachNestSelectOpen}
                    >
                      {attachNestTarget ||
                        t("flowDetails.pickSubflow", {
                          defaultValue: "Pick a flow",
                        })}
                    </MenuToggle>
                  )}
                >
                  <SelectList>
                    {importAttachTargetAliases.map((alias) => (
                      <SelectOption key={alias} value={alias}>
                        {alias}
                      </SelectOption>
                    ))}
                  </SelectList>
                </Select>
                <p className="pf-v5-u-font-size-sm pf-v5-u-color-200 pf-v5-u-mt-sm">
                  {t("flowDetails.importNestUnderFlowHelp", {
                    defaultValue:
                      "Choose the flow on this page under which new executions are created. Uncheck roots in the file to import a subset only.",
                  })}
                </p>
              </FormGroup>
            ) : null}
            {importBundle.parentOfRootFlowAlias &&
            !importAttachTargetAliases?.length ? (
              <FormGroup
                label={t("flowDetails.importAttachParentOverride", {
                  defaultValue: "Other realm parent (optional)",
                })}
              >
                <TextInput
                  placeholder={importBundle.parentOfRootFlowAlias}
                  value={attachParentOverride}
                  onChange={(_e, v) => setAttachParentOverride(v)}
                  aria-label="attach-parent-override"
                />
                <p className="pf-v5-u-font-size-sm pf-v5-u-color-200 pf-v5-u-mt-sm">
                  {t("flowDetails.importAttachParentOverrideHelp", {
                    defaultValue:
                      "Empty = JSON parent. Otherwise alias of an **existing** realm flow: imported sub-flow attaches there (e.g. move from flow A under B).",
                  })}
                </p>
              </FormGroup>
            ) : null}
            {importAttachTargetAliases?.length &&
            !allowFlowPageAttachRedirect &&
            !importBundle.parentOfRootFlowAlias ? (
              <p className="pf-v5-u-font-size-sm pf-v5-u-color-200 pf-v5-u-mb-md">
                {t("flowDetails.importFullSelectionNestDisabled", {
                  defaultValue:
                    "Whole file selected: attach follows JSON structure. Uncheck flows to import a branch only and pick parent on this page.",
                })}
              </p>
            ) : null}
            <FormGroup
              label={t("flowDetails.importConflict", { defaultValue: "On conflict" })}
            >
              <Radio
                id="ic-skip-root"
                name="ic-root"
                isChecked={importConflict === "skip"}
                onChange={() => setImportConflict("skip")}
                label={t("flowDetails.importSkip", { defaultValue: "Skip existing" })}
              />
              <Radio
                id="ic-suffix-root"
                name="ic-root"
                isChecked={importConflict === "suffix"}
                onChange={() => setImportConflict("suffix")}
                label={t("flowDetails.importSuffix", {
                  defaultValue: "Suffix if alias exists",
                })}
              />
            </FormGroup>
            {importConflict === "suffix" ? (
              <FormGroup
                label={t("flowDetails.importConflictSuffixLabel", {
                  defaultValue: "Conflict suffix",
                })}
              >
                <TextInput
                  value={importConflictSuffix}
                  onChange={(_e, v) => setImportConflictSuffix(v)}
                  aria-label="import-conflict-suffix"
                  placeholder="_new"
                />
                <p className="pf-v5-u-font-size-sm pf-v5-u-color-200 pf-v5-u-mt-sm">
                  {t("flowDetails.importConflictSuffixHelp", {
                    defaultValue:
                      "If prefix+flow name already exists on the realm, this text is appended (e.g. prefix `copy-`, flow `browser` -> `copy-browser_new`). Repeated collisions: `_new`, then `_new_2`, etc. Suggested default: _new",
                  })}
                </p>
              </FormGroup>
            ) : null}
            <FormGroup
              label={t("flowDetails.importPickRootFlows", {
                defaultValue: "Root flows to import",
              })}
            >
              <p className="pf-v5-u-font-size-sm pf-v5-u-color-200 pf-v5-u-mb-md">
                {t("flowDetails.importPickRootFlowsHelp", {
                  defaultValue:
                    "Sub-flows from the file are included with each selected root.",
                })}
              </p>
              <div className="pf-v5-u-display-flex pf-v5-u-flex-wrap pf-v5-u-align-items-baseline pf-v5-u-gap-xl pf-v5-u-mb-md">
                <Button
                  variant="link"
                  isInline
                  isDisabled={rootAliasesForImportUi.length === 0}
                  onClick={() =>
                    setImportSelected(
                      importBundle
                        ? expandRootImportSelection(
                            importBundle,
                            new Set(rootAliasesForImportUi),
                          )
                        : new Set(),
                    )
                  }
                >
                  {t("flowDetails.importSelectAllRoots", {
                    defaultValue: "Select all",
                  })}
                </Button>
                <Button
                  variant="link"
                  isInline
                  onClick={() => setImportSelected(new Set())}
                >
                  {t("flowDetails.importDeselectAll", {
                    defaultValue: "Clear",
                  })}
                </Button>
              </div>
              {rootAliasesForImportUi.map((alias) => {
                  const stepLabels = listExecutionStepLabelsForFlow(
                    importBundle,
                    alias,
                  );
                  const def = defaultImportTarget(alias);
                  const isSel = importSelected.has(alias);
                  const unresolved =
                    isSel && previewAliasMap && !previewAliasMap.has(alias);
                  const dup = isSel && duplicateTargetAliases.has(alias);
                  const realmCollides = isSel && realmFlowAliases.has(def);
                  const hasManual = aliasOverridesMap.has(alias);
                  const labelDanger = !!(unresolved || dup);
                  const labelWarnSkip =
                    importConflict === "skip" &&
                    isSel &&
                    realmCollides &&
                    !hasManual;
                  const suffixHint =
                    importConflict === "suffix" &&
                    isSel &&
                    realmCollides &&
                    !hasManual &&
                    !labelDanger;
                  const showRename =
                    isSel &&
                    (labelDanger ||
                      labelWarnSkip ||
                      suffixHint ||
                      (importAliasRenames[alias] ?? "") !== "");
                  return (
                    <div key={alias}>
                      <Checkbox
                          id={`imp-root-${alias}`}
                          isChecked={importSelected.has(alias)}
                          onChange={(_e, checked) => {
                            setImportSelected((prev) => {
                              const n = new Set(prev);
                              if (!checked) {
                                n.delete(alias);
                                for (const d of getDescendantAliasesInBundle(
                                  importBundle,
                                  alias,
                                )) {
                                  n.delete(d);
                                }
                                setImportAliasRenames((r) => {
                                  const next = { ...r };
                                  delete next[alias];
                                  for (const d of getDescendantAliasesInBundle(
                                    importBundle,
                                    alias,
                                  )) {
                                    delete next[d];
                                  }
                                  return next;
                                });
                                return n;
                              }
                              n.add(alias);
                              for (const d of getDescendantAliasesInBundle(
                                importBundle,
                                alias,
                              )) {
                                n.add(d);
                              }
                              return n;
                            });
                          }}
                          label={
                            <span>
                              <strong
                                style={
                                  labelDanger || labelWarnSkip
                                    ? {
                                        color:
                                          "var(--pf-v5-global--danger-color--100)",
                                      }
                                    : suffixHint
                                      ? {
                                          color:
                                            "var(--pf-v5-global--warning-color--200)",
                                        }
                                      : undefined
                                }
                              >
                                {alias}
                              </strong>
                              {labelDanger || labelWarnSkip ? (
                                <span
                                  className="pf-v5-u-font-size-sm"
                                  style={{
                                    marginLeft: "0.35rem",
                                    color:
                                      "var(--pf-v5-global--danger-color--100)",
                                  }}
                                >
                                  {t("flowDetails.importAliasRealmTaken", {
                                    defaultValue:
                                      " target alias \"{{target}}\" already on realm",
                                    target:
                                      importAliasRenames[alias]?.trim() || def,
                                  })}
                                </span>
                              ) : suffixHint ? (
                                <span
                                  className="pf-v5-u-font-size-sm pf-v5-u-color-200"
                                  style={{ marginLeft: "0.35rem" }}
                                >
                                  {t("flowDetails.importAliasSuffixHint", {
                                    defaultValue:
                                      " on realm: suffix \"{{suffix}}\" (preview alias: {{resolved}})",
                                    suffix:
                                      importConflictSuffix.trim() || "_new",
                                    resolved:
                                      previewAliasMap?.get(alias) ??
                                      `${def}${importConflictSuffix.trim() || "_new"}`,
                                  })}
                                </span>
                              ) : null}
                            </span>
                          }
                        />
                        {showRename ? (
                          <div
                            className="pf-v5-u-mb-sm pf-v5-u-pl-lg"
                            style={{ maxWidth: "28rem" }}
                          >
                            <TextInput
                              type="text"
                              aria-label={t(
                                "flowDetails.importAliasRenameAria",
                                {
                                  defaultValue: "Realm alias for {{alias}}",
                                  alias,
                                },
                              )}
                              placeholder={t(
                                "flowDetails.importAliasRenamePlaceholder",
                                {
                                  defaultValue:
                                    "Final realm alias (empty = default)",
                                },
                              )}
                              value={importAliasRenames[alias] ?? ""}
                              onChange={(_e, v) =>
                                setImportAliasRenames((prev) => ({
                                  ...prev,
                                  [alias]: v,
                                }))
                              }
                            />
                          </div>
                        ) : null}
                        {stepLabels.length > 0 ? (
                          <ul
                            className="pf-v5-u-font-size-sm pf-v5-u-mt-xs pf-v5-u-mb-md pf-v5-u-pl-lg"
                            style={{
                              listStyle: "disc",
                              maxHeight: "10rem",
                              overflowY: "auto",
                            }}
                          >
                            {stepLabels.map((line, i) => (
                              <li
                                key={`${alias}-step-${i}`}
                                style={{
                                  fontFamily:
                                    "var(--pf-v5-global--FontFamily--monospace)",
                                }}
                              >
                                {line}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                    </div>
                  );
                })}
            </FormGroup>
          </>
        )}
      </Form>
    </Modal>
  );
}
