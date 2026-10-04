import { Dialog } from "@ark-ui/solid";
import LoaderCircle from "lucide-solid/icons/loader-circle";
import type { JSX } from "solid-js";
import { Portal } from "solid-js/web";

export function Button(
  props: JSX.ButtonHTMLAttributes<HTMLButtonElement> & {
    loading?: boolean;
    tone?: "primary" | "danger" | "quiet";
  },
) {
  return (
    <button
      {...props}
      class={`button button--${props.tone ?? "primary"} ${props.class ?? ""}`}
      disabled={props.disabled || props.loading}
    >
      {props.loading ? <Spinner /> : props.children}
    </button>
  );
}

export function Spinner() {
  return <LoaderCircle class="spinner" aria-label="处理中" />;
}

export function Alert(props: { tone: "info" | "warning" | "danger"; children: JSX.Element }) {
  return (
    <div class={`alert alert--${props.tone}`} role={props.tone === "danger" ? "alert" : "status"}>
      {props.children}
    </div>
  );
}

export function Badge(props: {
  tone: "neutral" | "info" | "success" | "warning" | "danger";
  children: JSX.Element;
}) {
  return <span class={`badge badge--${props.tone}`}>{props.children}</span>;
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  description: JSX.Element;
  confirmLabel: string;
  loading?: boolean;
  dangerous?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog.Root open={props.open} onOpenChange={(details) => !details.open && props.onClose()}>
      <Portal>
        <Dialog.Backdrop class="dialog-backdrop" />
        <Dialog.Positioner class="dialog-positioner">
          <Dialog.Content class="dialog-content">
            <Dialog.Title>{props.title}</Dialog.Title>
            <Dialog.Description
              asChild={(dialogProps) => <div {...dialogProps}>{props.description}</div>}
            />
            <div class="dialog-actions">
              <Dialog.CloseTrigger class="button button--quiet" disabled={props.loading}>
                取消
              </Dialog.CloseTrigger>
              <Button
                tone={props.dangerous ? "danger" : "primary"}
                loading={props.loading}
                onClick={props.onConfirm}
              >
                {props.confirmLabel}
              </Button>
            </div>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}
