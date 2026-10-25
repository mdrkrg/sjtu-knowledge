import DOMPurify from "dompurify";
import { Marked, Renderer } from "marked";
import { apiUrl, markdownResourceUrl } from "@/lib/http";

const escapeHtml = (value: string): string =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] ?? character,
  );

const safeLink = (href: string): boolean =>
  /^(?:https?:|mailto:)/i.test(href) || (href.startsWith("/") && !href.startsWith("//"));

const safeImage = (href: string): boolean =>
  markdownResourceUrl(href).startsWith(apiUrl("documents/")) && !href.startsWith("//");

const renderer = new Renderer();
renderer.html = ({ text }) => escapeHtml(text);
renderer.link = function ({ href, title, tokens }) {
  const text = this.parser.parseInline(tokens);
  if (!safeLink(href)) return text;
  const titleAttribute = title ? ` title="${escapeHtml(title)}"` : "";
  const externalAttributes = /^https?:/i.test(href)
    ? ' target="_blank" rel="noopener noreferrer"'
    : "";
  return `<a href="${escapeHtml(href)}"${titleAttribute}${externalAttributes}>${text}</a>`;
};
renderer.image = ({ href, title, text }) => {
  if (!safeImage(href)) return escapeHtml(text);
  const titleAttribute = title ? ` title="${escapeHtml(title)}"` : "";
  return `<img src="${escapeHtml(markdownResourceUrl(href))}" alt="${escapeHtml(text)}"${titleAttribute}>`;
};

const purifyOptions = {
  ALLOW_DATA_ATTR: false,
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|\/(?!\/))/i,
  FORBID_ATTR: ["style"],
  FORBID_TAGS: [
    "button",
    "cite",
    "embed",
    "form",
    "iframe",
    "input",
    "object",
    "option",
    "script",
    "select",
    "style",
    "svg",
    "textarea",
  ],
};

const trustedSentinelPattern =
  "\\uE000(?:workspace-evidence-(?:start|end)-\\d+|workspace-citation-\\d+-\\d+)\\uE001";
const trustedSentinel = new RegExp(trustedSentinelPattern, "gu");
const leadingSentinels = `(?:${trustedSentinelPattern})*`;
const trailingSentinels = `(?:${trustedSentinelPattern})*`;
const inlineDollarMath = new RegExp(
  `^(${leadingSentinels})\\$([^\\n$]|\\\\\\$)+?\\$(${trailingSentinels})(?=$|[\\s.,!?;:，。！？；：])`,
  "u",
);
const inlineTexMath = new RegExp(
  `^(${leadingSentinels})\\\\\\(([^\\n]|\\\\[^)])+?\\\\\\)(${trailingSentinels})(?=$|[\\s.,!?;:，。！？；：])`,
  "u",
);

interface SpecialToken {
  type: "workspaceMathBlock" | "workspaceMathInline" | "workspaceMermaid";
  raw: string;
  expression: string;
  displayMode?: boolean;
}

const specialSource = (className: string, raw: string): string =>
  `<span class="${className}"><code class="workspace-special-source">${escapeHtml(raw)}</code></span>`;

const markdown = new Marked({ gfm: true, renderer });
markdown.use({
  extensions: [
    {
      name: "workspaceMermaid",
      level: "block",
      start: (source) => source.search(/^(?: {0,3})(?:`{3,}|~{3,})mermaid(?:[ \t]*)$/mu),
      tokenizer(source): SpecialToken | undefined {
        const pattern = new RegExp(
          `^( {0,3})(\u0060{3,}|~{3,})mermaid[ \\t]*\\n([\\s\\S]*?)\\n\\1\\2[ \\t]*${trailingSentinels}(?:\\n|$)`,
          "u",
        );
        const match = pattern.exec(source);
        if (!match?.[0] || match[3] === undefined) return undefined;
        return { type: "workspaceMermaid", raw: match[0], expression: match[3] };
      },
      renderer(token) {
        return specialSource("workspace-mermaid", (token as SpecialToken).raw);
      },
    },
    {
      name: "workspaceMathBlock",
      level: "block",
      start: (source) => source.search(/^ {0,3}(?:\$\$|\\\[)/mu),
      tokenizer(source): SpecialToken | undefined {
        const patterns = [
          new RegExp(`^ {0,3}\\$\\$([^\\n]+?)\\$\\$[ \\t]*${trailingSentinels}(?:\\n|$)`, "u"),
          new RegExp(
            `^ {0,3}\\$\\$[ \\t]*\\n([\\s\\S]*?)\\n {0,3}\\$\\$[ \\t]*${trailingSentinels}(?:\\n|$)`,
            "u",
          ),
          new RegExp(`^ {0,3}\\\\\\[([^\\n]+?)\\\\\\][ \\t]*${trailingSentinels}(?:\\n|$)`, "u"),
          new RegExp(
            `^ {0,3}\\\\\\[[ \\t]*\\n([\\s\\S]*?)\\n {0,3}\\\\\\][ \\t]*${trailingSentinels}(?:\\n|$)`,
            "u",
          ),
        ];
        const match = patterns.map((pattern) => pattern.exec(source)).find(Boolean);
        const expression = match?.[1];
        if (!match?.[0] || !expression?.trim()) return undefined;
        return {
          type: "workspaceMathBlock",
          raw: match[0],
          expression: expression.replace(trustedSentinel, ""),
          displayMode: true,
        };
      },
      renderer(token) {
        return specialSource("workspace-math workspace-math-block", (token as SpecialToken).raw);
      },
    },
    {
      name: "workspaceMathInline",
      level: "inline",
      start: (source) =>
        source.search(
          /(?:\uE000workspace-(?:evidence-(?:start|end)-\d+|citation-\d+-\d+)\uE001)*(?:\$|\\\()/u,
        ),
      tokenizer(source): SpecialToken | undefined {
        const match = inlineDollarMath.exec(source) ?? inlineTexMath.exec(source);
        if (!match?.[0]) return undefined;
        const openingSentinelsLength = match[1]?.length ?? 0;
        const closingSentinelsLength = match[3]?.length ?? 0;
        const delimiterLength = match[0].startsWith("\\(", openingSentinelsLength) ? 2 : 1;
        const expression = match[0].slice(
          openingSentinelsLength + delimiterLength,
          match[0].length - closingSentinelsLength - delimiterLength,
        );
        if (!expression || /^\s|\s$/u.test(expression)) return undefined;
        return {
          type: "workspaceMathInline",
          raw: match[0],
          expression: expression.replace(trustedSentinel, ""),
          displayMode: false,
        };
      },
      renderer(token) {
        return specialSource("workspace-math workspace-math-inline", (token as SpecialToken).raw);
      },
    },
  ],
});

const parseSafeMarkdown = (source: string): string =>
  DOMPurify.sanitize(markdown.parse(source, { async: false }) as string, purifyOptions);

export const safeMarkdownHtml = (source: string): string => parseSafeMarkdown(source);

export interface MarkdownRenderSession {
  enhance(): Promise<void>;
  cancel(): void;
}

interface SpecialPlaceholder {
  element: HTMLElement;
  source: HTMLElement;
  raw: string;
  expression: string;
  kind: "math" | "mermaid";
  displayMode: boolean;
}

const rootGenerations = new WeakMap<HTMLElement, number>();
let mermaidSequence = 0;
let mermaidInitialized = false;

const appendError = (element: HTMLElement, message: string): void => {
  if (element.querySelector(":scope > .workspace-special-error")) return;
  const error = document.createElement("span");
  error.className = "workspace-special-error";
  error.setAttribute("role", "status");
  error.textContent = message;
  element.append(error);
};

const sourceIsIntact = (root: HTMLElement, placeholder: SpecialPlaceholder): boolean => {
  const { element, source, raw } = placeholder;
  return (
    element.isConnected &&
    root.contains(element) &&
    source.parentElement === element &&
    element.firstElementChild === source &&
    source.childNodes.length === 1 &&
    source.firstChild?.nodeType === Node.TEXT_NODE &&
    source.textContent === raw
  );
};

const sanitizeMermaidSvg = (value: string): SVGSVGElement | undefined => {
  const uriAttributes = new Set(["href", "xlink:href", "src", "action", "formaction", "poster"]);
  const hook = (
    _node: Element,
    data: { attrName: string; attrValue: string; keepAttr: boolean },
  ) => {
    const name = data.attrName.toLowerCase();
    if (name.startsWith("on") || name === "style") data.keepAttr = false;
    if (
      uriAttributes.has(name) &&
      (!(name === "href" || name === "xlink:href") || !data.attrValue.startsWith("#"))
    ) {
      data.keepAttr = false;
    }
  };
  DOMPurify.addHook("uponSanitizeAttribute", hook);
  let sanitized: string;
  try {
    sanitized = DOMPurify.sanitize(value, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_ATTR: ["style"],
      FORBID_TAGS: ["script", "foreignObject", "iframe", "object", "embed", "style"],
    });
  } finally {
    DOMPurify.removeHook("uponSanitizeAttribute", hook);
  }
  const template = document.createElement("template");
  template.innerHTML = sanitized;
  const svg = template.content.firstElementChild;
  if (
    template.content.children.length !== 1 ||
    !(svg instanceof SVGSVGElement) ||
    !svg.getAttribute("viewBox")?.trim() ||
    !svg.querySelector("path, line, polyline, polygon, rect, circle, ellipse, text")
  ) {
    return undefined;
  }
  return svg;
};

export const renderSafeMarkdown = (root: HTMLElement, source: string): MarkdownRenderSession => {
  const generation = (rootGenerations.get(root) ?? 0) + 1;
  rootGenerations.set(root, generation);
  let cancelled = false;
  let placeholders: SpecialPlaceholder[] = [];
  try {
    root.innerHTML = source.trim() ? parseSafeMarkdown(source) : "";
    for (const image of root.querySelectorAll("img")) image.onerror = () => image.remove();
    placeholders = [...root.querySelectorAll<HTMLElement>(".workspace-math, .workspace-mermaid")]
      .map((element): SpecialPlaceholder | undefined => {
        const sourceNode = element.querySelector<HTMLElement>(
          ":scope > code.workspace-special-source",
        );
        const raw = sourceNode?.textContent;
        if (!sourceNode || raw === undefined) return undefined;
        if (element.classList.contains("workspace-mermaid")) {
          const match = new RegExp(
            `^(?: {0,3})(?:\u0060{3,}|~{3,})mermaid[ \\t]*\\n([\\s\\S]*?)\\n {0,3}(?:\u0060{3,}|~{3,})[ \\t]*${trailingSentinels}(?:\\n|$)`,
            "u",
          ).exec(raw);
          if (!match?.[1]) return undefined;
          return {
            element,
            source: sourceNode,
            raw,
            expression: match[1].replace(trustedSentinel, ""),
            kind: "mermaid",
            displayMode: true,
          };
        }
        const displayMode = element.classList.contains("workspace-math-block");
        const withoutSentinels = raw.replace(trustedSentinel, "");
        const expression = displayMode
          ? withoutSentinels
              .replace(/^ {0,3}(?:\$\$|\\\[)[ \t]*(?:\n)?/u, "")
              .replace(/(?:\n)? {0,3}(?:\$\$|\\\])[ \t]*\n*$/u, "")
          : withoutSentinels.startsWith("\\(")
            ? withoutSentinels.slice(2, -2)
            : withoutSentinels.slice(1, -1);
        return {
          element,
          source: sourceNode,
          raw,
          expression: expression.replace(trustedSentinel, ""),
          kind: "math",
          displayMode,
        };
      })
      .filter((value): value is SpecialPlaceholder => value !== undefined);
  } catch {
    root.textContent = source;
  }

  const current = (placeholder: SpecialPlaceholder): boolean =>
    !cancelled && rootGenerations.get(root) === generation && sourceIsIntact(root, placeholder);

  return {
    cancel() {
      cancelled = true;
    },
    async enhance() {
      await Promise.all(
        placeholders.map(async (placeholder) => {
          if (!current(placeholder)) {
            if (!cancelled && rootGenerations.get(root) === generation) {
              appendError(
                placeholder.element,
                placeholder.kind === "math" ? "公式渲染失败" : "图表渲染失败",
              );
            }
            return;
          }
          try {
            if (placeholder.kind === "math") {
              const { default: katex } = await import("katex");
              if (!current(placeholder)) return;
              const target = document.createElement("span");
              katex.render(placeholder.expression, target, {
                displayMode: placeholder.displayMode,
                output: "htmlAndMathml",
                throwOnError: true,
                trust: false,
                strict: "error",
                maxExpand: 1000,
                maxSize: 20,
              });
              if (!current(placeholder)) return;
              placeholder.source.replaceWith(...target.childNodes);
              return;
            }
            if (placeholder.expression.length > 50_000) throw new Error("Diagram too large");
            const { default: mermaid } = await import("mermaid");
            if (!mermaidInitialized) {
              mermaid.initialize({
                startOnLoad: false,
                securityLevel: "strict",
                suppressErrorRendering: true,
                htmlLabels: false,
                maxTextSize: 50_000,
                maxEdges: 500,
              });
              mermaidInitialized = true;
            }
            if (!current(placeholder)) return;
            const rendered = await mermaid.render(
              `workspace-mermaid-${++mermaidSequence}`,
              placeholder.expression,
            );
            if (!current(placeholder)) return;
            const svg = sanitizeMermaidSvg(rendered.svg);
            if (!svg) throw new Error("Unsafe diagram output");
            placeholder.source.replaceWith(svg);
          } catch {
            if (current(placeholder)) {
              appendError(
                placeholder.element,
                placeholder.kind === "math" ? "公式渲染失败" : "图表渲染失败",
              );
            }
          }
        }),
      );
    },
  };
};
