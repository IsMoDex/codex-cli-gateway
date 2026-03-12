import type { ExecSettings, JsonValue, RecentMessage } from "../types";

function formatJsonBlock(value: JsonValue | Record<string, JsonValue> | undefined) {
  if (!value || (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0)) {
    return "none";
  }

  return JSON.stringify(value, null, 2);
}

function formatRecentMessages(messages: RecentMessage[] | undefined) {
  if (!messages || messages.length === 0) return "none";

  return messages
    .map((message, index) => {
      const attachmentLine =
        message.attachmentNames && message.attachmentNames.length > 0 ? `Attachments: ${message.attachmentNames.join(", ")}` : "Attachments: none";
      return [`#${index + 1} ${message.role.toUpperCase()}`, attachmentLine, message.content].join("\n");
    })
    .join("\n\n");
}

export function buildPrompt(input: {
  message: string;
  settings: ExecSettings;
  recentMessages?: RecentMessage[];
  metadata?: Record<string, JsonValue>;
  imageNames: string[];
}) {
  const sections = [
    "You are running behind an application API gateway.",
    "Answer only to the user's request and follow the provided system instructions exactly.",
    "",
    "SESSION SYSTEM PROMPT",
    input.settings.systemPrompt?.trim() || "none",
    "",
    "SESSION METADATA",
    formatJsonBlock(input.metadata),
    "",
    "RECENT MESSAGES",
    formatRecentMessages(input.recentMessages),
    "",
    "CURRENT IMAGE ATTACHMENTS",
    input.imageNames.length > 0 ? input.imageNames.join(", ") : "none",
    "",
    "USER REQUEST",
    input.message.trim(),
    "",
    "If an output schema is supplied, your final answer must strictly match it."
  ];

  return sections.join("\n");
}
