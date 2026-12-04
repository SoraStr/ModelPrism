import React, { useEffect, useId, useRef } from "react";
import { CloseIcon } from "../shared/FormControls.js";

export interface NativeModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  narrow?: boolean;
  className?: string;
  dismissible?: boolean;
  closeLabel: string;
  closeTitle?: string;
  children: React.ReactNode;
}

export const NativeModal: React.FC<NativeModalProps> = ({
  open,
  onClose,
  title,
  narrow = false,
  className,
  dismissible = true,
  closeLabel,
  closeTitle,
  children,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    dialog.setAttribute("closedby", dismissible ? "any" : "closerequest");
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
      dialog.returnValue = "";
    }
  }, [open, dismissible]);

  const handleClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = "";
    }
    onClose();
  };

  // Fallback for browsers without native `closedby="any"` support (per modern-web-guidance `dialog`)
  const isOutside = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const r = dialog.getBoundingClientRect();
    return (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    );
  };

  return (
    <dialog
      ref={dialogRef}
      className={`app-dialog ${narrow ? "is-narrow" : ""} ${className ?? ""}`.trim()}
      aria-labelledby={titleId}
      onClose={handleClose}
      onPointerDown={(e) => {
        if (!dismissible || "closedBy" in HTMLDialogElement.prototype) return;
        pressedOutsideRef.current = isOutside(e);
      }}
      onPointerUp={(e) => {
        if (!dismissible || "closedBy" in HTMLDialogElement.prototype) return;
        if (pressedOutsideRef.current && isOutside(e)) {
          dialogRef.current?.close();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="dialog-header">
        <h1 id={titleId} className="dialog-title">
          {title}
        </h1>
        <button
          type="button"
          className="ibtn"
          aria-label={closeLabel}
          title={closeTitle}
          onClick={() => {
            dialogRef.current?.close();
          }}
        >
          <CloseIcon />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>
  );
};
