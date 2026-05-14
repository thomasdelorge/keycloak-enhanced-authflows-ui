import type { KeyboardEvent } from "react";

export type ModalPrimaryEnterOptions = {
  /** When true, Enter does not trigger the primary action. */
  disabled?: boolean;
};

/**
 * Map Enter to the modal primary action: same intent as Apply / Save / Download.
 * Skips textarea (newline), IME composition, footer (native primary), list roles,
 * and radio / checkbox / file inputs (keep their default behaviour).
 */
export function handleModalPrimaryEnter(
  e: KeyboardEvent,
  runPrimary: () => void | Promise<void>,
  opts?: ModalPrimaryEnterOptions,
): void {
  if (opts?.disabled) return;
  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
  if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;

  const el = e.target as HTMLElement | null;
  if (!el) return;
  if (el.closest(".pf-v5-c-modal-box__close, .pf-v5-c-modal__close"))
    return;
  if (el.tagName === "TEXTAREA" || el.isContentEditable) return;

  if (el.tagName === "INPUT") {
    const t = (el as HTMLInputElement).type;
    if (t === "radio" || t === "checkbox" || t === "file") return;
  }

  const role = el.getAttribute("role");
  if (
    role === "listbox" ||
    role === "option" ||
    role === "menu" ||
    role === "menuitem" ||
    role === "menuitemradio" ||
    role === "menuitemcheckbox"
  ) {
    return;
  }

  if (
    el.closest(
      ".pf-v5-c-modal-box__footer, .pf-v5-c-modal__footer",
    )
  )
    return;

  e.preventDefault();
  e.stopPropagation();
  void Promise.resolve(runPrimary());
}
