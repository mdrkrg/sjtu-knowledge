/**
 * Public copy for chat failures. Provider and internal messages are diagnostic
 * text, so the code decides what the interface shows; an unknown code falls
 * back to a retryable sentence instead of exposing the raw error.
 */
const CHAT_ERROR_MESSAGES: Record<string, string> = {
  configuration_error: "回答服务配置异常，请联系管理员。",
  context_overflow: "检索上下文超出模型限制，请缩小检索范围后重试。",
  empty_answer: "未生成回答内容，请重新提问。",
  generation_timeout: "回答服务响应超时，请重试。",
  invalid_knowledge_scope: "所选知识范围无效，请重新选择后重试。",
  provider_error: "回答服务暂时不可用，请稍后重试。",
  retrieval_timeout: "资料检索超时，请重试。",
};

export function chatErrorMessage(code: string): string {
  return CHAT_ERROR_MESSAGES[code] ?? "回答生成失败，请重试。";
}
