import IntlMessageFormat from "intl-messageformat";
import { createMemo, type JSX } from "solid-js";
import { ControlPill } from "./control-pill";
import { Badge } from "./ui";

interface ControlToken {
  kind: "control";
  children: RichPart[];
}

interface StatusToken {
  kind: "status";
  children: RichPart[];
}

type RichPart = string | ControlToken | StatusToken;

const formatters = new Map<string, IntlMessageFormat>();

function formatter(message: string, locale: string): IntlMessageFormat {
  const key = `${locale}\u0000${message}`;
  const cached = formatters.get(key);
  if (cached) return cached;
  const created = new IntlMessageFormat(message, locale);
  formatters.set(key, created);
  return created;
}

function format(message: string, locale: string): RichPart[] {
  const output = formatter(message, locale).format<ControlToken | StatusToken>({
    control: (children) => ({ kind: "control", children }),
    status: (children) => ({ kind: "status", children }),
  });
  return Array.isArray(output) ? output : [output];
}

function render(parts: RichPart[]): JSX.Element {
  return parts.map((part) => {
    if (typeof part === "string") return part;
    if (part.kind === "control") return <ControlPill>{render(part.children)}</ControlPill>;
    return <Badge tone="danger">{render(part.children)}</Badge>;
  });
}

/** One inline root keeps the message a single item in flex/grid parents. */
export function RichMessage(props: { message: string; locale?: string }) {
  const parts = createMemo(() => format(props.message, props.locale ?? "zh-CN"));
  return <span>{render(parts())}</span>;
}
