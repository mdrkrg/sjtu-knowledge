import DOMPurify from "dompurify";
import { marked, Renderer } from "marked";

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
  href.startsWith("/api/documents/") && !href.startsWith("//");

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
  return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${titleAttribute}>`;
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

export const safeMarkdownHtml = (source: string): string =>
  DOMPurify.sanitize(marked.parse(source, { async: false, renderer }), purifyOptions);

export const renderSafeMarkdown = (root: HTMLElement, source: string): void => {
  try {
    root.innerHTML = source.trim() ? safeMarkdownHtml(source) : "";
    for (const image of root.querySelectorAll("img")) image.onerror = () => image.remove();
  } catch {
    root.textContent = source;
  }
};
