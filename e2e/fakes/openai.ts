import { setTimeout as delay } from "node:timers/promises";
import { type FakeServer, json, startFakeServer } from "./support.ts";

const decodeXml = (text: string) =>
  text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
const tagText = (text: string, tag: string) => {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "u").exec(text);
  return match ? decodeXml(match[1]) : text;
};

/** Loopback-only OpenAI-compatible echo; never calls an external model. */
export async function startEchoOpenAI(options: {
  port: number;
  chunkDelayMs?: number;
}): Promise<FakeServer> {
  return startFakeServer({
    name: "openai-echo",
    port: options.port,
    handle: async (request, response, body) => {
      if (request.url !== "/v1/chat/completions" || request.method !== "POST") return;
      const input = body as {
        model?: string;
        stream?: boolean;
        messages?: { role?: string; content?: string }[];
      } | null;
      const content = Array.isArray(input?.messages)
        ? input.messages.findLast((message) => message?.role === "user")?.content
        : undefined;
      if (
        typeof content !== "string" ||
        (input?.stream !== undefined && typeof input.stream !== "boolean")
      ) {
        json(response, 400, { error: { message: "messages must contain a string user message" } });
        return;
      }
      const query = tagText(content, input?.stream ? "query" : "user-input");
      if (!input?.stream) {
        json(response, 200, {
          id: "dev-echo-title",
          object: "chat.completion",
          model: "dev-echo",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content:
                  Array.from(query.replace(/\s+/gu, " ").trim()).slice(0, 20).join("") ||
                  "本地调试对话",
              },
              finish_reason: "stop",
            },
          ],
        });
        return;
      }
      const units = [
        ...content.matchAll(/<unit id="([1-9]\d*)" kind="[^"]*">([\s\S]*?)<\/unit>/gu),
      ];
      const evidence = units[0];
      const excerpt = evidence
        ? Array.from(decodeXml(evidence[2]).replace(/\s+/gu, " ").trim()).slice(0, 160).join("")
        : "";
      const answer =
        `# 本地 Echo\n\n你输入了：\n\n${query
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n")}\n\n` +
        (evidence
          ? `示例资料：${excerpt}<cite ids="${evidence[1]}"/>\n\n`
          : "未选择可引用资料。\n\n") +
        '- **这是本地假回答**，不代表检索或模型质量。\n- 可以调试 Markdown、流式加载和会话持久化。\n\n```ts\nconst mode = "local-echo";\n```\n';
      response.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
      });
      const abort = new AbortController();
      const onClose = () => abort.abort();
      response.once("close", onClose);
      const emit = (delta: Record<string, string>, finishReason: string | null = null) => {
        response.write(
          `data: ${JSON.stringify({
            id: "dev-echo-answer",
            object: "chat.completion.chunk",
            model: "dev-echo",
            choices: [{ index: 0, delta, finish_reason: finishReason }],
          })}\n\n`,
        );
      };
      try {
        emit({ role: "assistant" });
        const chars = Array.from(answer);
        for (let offset = 0; offset < chars.length && !abort.signal.aborted; offset += 12) {
          emit({ content: chars.slice(offset, offset + 12).join("") });
          await delay(options.chunkDelayMs ?? 35, undefined, { signal: abort.signal });
        }
        if (!abort.signal.aborted) {
          emit({}, "stop");
          response.end("data: [DONE]\n\n");
        }
      } catch (error) {
        if (!abort.signal.aborted) throw error;
      } finally {
        response.off("close", onClose);
      }
    },
  });
}
