import IntlMessageFormat from "intl-messageformat";
import { createMemo, type JSX } from "solid-js";
import { ControlPill } from "./control-pill";

interface ControlToken {
  kind: "control";
  children: RichPart[];
}

type RichPart = string | ControlToken;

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
  const output = formatter(message, locale).format<ControlToken>({
    control: (children) => ({ kind: "control", children }),
  });
  return Array.isArray(output) ? output : [output];
}

function render(parts: RichPart[]): JSX.Element {
  return parts.map((part) =>
    typeof part === "string" ? part : <ControlPill>{render(part.children)}</ControlPill>,
  );
}

/** One inline root keeps the message a single item in flex/grid parents. */
export function RichMessage(props: { message: string; locale?: string }) {
  const parts = createMemo(() => format(props.message, props.locale ?? "zh-CN"));
  return <span>{render(parts())}</span>;
}
