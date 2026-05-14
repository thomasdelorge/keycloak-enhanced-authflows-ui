import { ReactElement, ReactNode, useId, useState } from "react";
import {
  Button,
  ButtonVariant,
  Modal,
  ModalVariant,
} from "@patternfly/react-core";
import { useTranslation } from "react-i18next";
import type { TOptions } from "i18next";
import { handleModalPrimaryEnter } from "../../authentication/components/modal-enter-submit";

export const useConfirmDialog = (
  props: ConfirmDialogProps,
): [() => void, () => ReactElement] => {
  const [show, setShow] = useState(false);

  function toggleDialog() {
    setShow((s) => !s);
  }

  const Dialog = () => (
    <ConfirmDialogModal
      key="confirmDialog"
      {...props}
      open={show}
      toggleDialog={toggleDialog}
    />
  );
  return [toggleDialog, Dialog];
};

export interface ConfirmDialogModalProps extends ConfirmDialogProps {
  open: boolean;
  toggleDialog: () => void;
}

export type ConfirmDialogProps = {
  titleKey: string;
  /** Optional i18n interpolation options for `titleKey` (second argument to `t()`). */
  titleOptions?: TOptions;
  messageKey?: string;
  noCancelButton?: boolean;
  confirmButtonDisabled?: boolean;
  cancelButtonLabel?: string;
  continueButtonLabel?: string;
  continueButtonVariant?: ButtonVariant;
  variant?: ModalVariant;
  onConfirm: () => void;
  onCancel?: () => void;
  children?: ReactNode;
};

export const ConfirmDialogModal = ({
  titleKey,
  titleOptions,
  messageKey,
  noCancelButton,
  cancelButtonLabel,
  continueButtonLabel,
  continueButtonVariant,
  onConfirm,
  onCancel,
  children,
  open = true,
  variant = ModalVariant.small,
  toggleDialog,
  confirmButtonDisabled,
}: ConfirmDialogModalProps) => {
  const { t } = useTranslation();
  const reactId = useId();
  const continueId = `modal-confirm-${reactId.replace(/:/g, "")}`;

  const confirm = () => {
    onConfirm();
    toggleDialog();
  };

  const cancel = () => {
    if (onCancel) onCancel();
    toggleDialog();
  };

  return (
    <Modal
      title={t(titleKey, titleOptions)}
      isOpen={open}
      onClose={toggleDialog}
      variant={variant}
      elementToFocus={`#${continueId}`}
      onKeyDown={(e) =>
        handleModalPrimaryEnter(e, () => {
          if (confirmButtonDisabled) return;
          confirm();
        }, { disabled: !!confirmButtonDisabled })
      }
      actions={[
        <Button
          id={continueId}
          data-testid="confirm"
          key="confirm"
          type="button"
          isDisabled={confirmButtonDisabled}
          variant={continueButtonVariant || ButtonVariant.primary}
          onClick={confirm}
        >
          {t(continueButtonLabel || "continue")}
        </Button>,
        !noCancelButton && (
          <Button
            id={`modal-cancel-${reactId.replace(/:/g, "")}`}
            data-testid="cancel"
            key="cancel"
            type="button"
            variant={ButtonVariant.link}
            onClick={cancel}
          >
            {t(cancelButtonLabel || "cancel")}
          </Button>
        ),
      ].filter(Boolean)}
    >
      {!messageKey && children}
      {messageKey && t(messageKey)}
    </Modal>
  );
};
