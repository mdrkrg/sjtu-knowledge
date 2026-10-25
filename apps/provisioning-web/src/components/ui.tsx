import { Dialog } from "@ark-ui/solid/dialog";
import { A } from "@solidjs/router";
import LoaderCircle from "lucide-solid/icons/loader-circle";
import { type ComponentProps, type JSX, splitProps } from "solid-js";
import { Portal } from "solid-js/web";
import { css, cx } from "styled-system/css";
import { portalAlert, portalBadge, portalButton } from "styled-system/recipes";
import type { SystemStyleObject } from "styled-system/types";
import { styles } from "@/styles/ui";

export function Button(
  props: Omit<
    JSX.ButtonHTMLAttributes<HTMLButtonElement>,
    "class" | "className" | "classList" | "style"
  > & {
    loading?: boolean;
    tone?: "primary" | "danger" | "quiet";
    css?: SystemStyleObject;
  },
) {
  const [local, rest] = splitProps(props, ["loading", "tone", "css", "disabled", "children"]);
  return (
    <button
      {...rest}
      class={cx(portalButton({ tone: local.tone }), css(local.css))}
      disabled={local.disabled || local.loading}
    >
      {local.loading ? <Spinner /> : local.children}
    </button>
  );
}

export function LinkButton(
  props: Omit<
    JSX.AnchorHTMLAttributes<HTMLAnchorElement>,
    "class" | "className" | "classList" | "style"
  > & {
    tone?: "primary" | "danger" | "quiet";
    css?: SystemStyleObject;
  },
) {
  const [local, rest] = splitProps(props, ["tone", "css", "children"]);
  return (
    <a {...rest} class={cx(portalButton({ tone: local.tone }), css(local.css))}>
      {local.children}
    </a>
  );
}

export function RouterLinkButton(
  props: Omit<ComponentProps<typeof A>, "class" | "className" | "classList" | "style"> & {
    tone?: "primary" | "danger" | "quiet";
    css?: SystemStyleObject;
  },
) {
  const [local, rest] = splitProps(props, ["tone", "css", "children"]);
  return (
    <A {...rest} class={cx(portalButton({ tone: local.tone }), css(local.css))}>
      {local.children}
    </A>
  );
}

export function Spinner() {
  return <LoaderCircle class={css(styles.spinner)} aria-label="处理中" />;
}

export function Alert(props: { tone: "info" | "warning" | "danger"; children: JSX.Element }) {
  return (
    <div
      class={portalAlert({ tone: props.tone })}
      role={props.tone === "danger" ? "alert" : "status"}
    >
      {props.children}
    </div>
  );
}

export function Badge(props: {
  tone: "neutral" | "info" | "success" | "warning" | "danger";
  children: JSX.Element;
}) {
  return <span class={portalBadge({ tone: props.tone })}>{props.children}</span>;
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
        <Dialog.Backdrop class={css(styles.backdrop)} />
        <Dialog.Positioner class={css(styles.positioner)}>
          <Dialog.Content class={css(styles.dialog)}>
            <Dialog.Title class={css(styles.dialogTitle)}>{props.title}</Dialog.Title>
            <Dialog.Description
              asChild={(dialogProps) => <div {...dialogProps}>{props.description}</div>}
            />
            <div class={css(styles.actions)}>
              <Dialog.CloseTrigger class={portalButton({ tone: "quiet" })} disabled={props.loading}>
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
