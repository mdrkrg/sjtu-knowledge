import citationSystemPromptSource from "./prompts/citation-system.md?raw";
import titleSystemPromptSource from "./prompts/title-system.md?raw";

const withoutTrailingLineBreaks = (prompt: string): string => prompt.replace(/[\r\n]+$/, "");

export const CITATION_SYSTEM_PROMPT = withoutTrailingLineBreaks(citationSystemPromptSource);
export const TITLE_SYSTEM_PROMPT = withoutTrailingLineBreaks(titleSystemPromptSource);
