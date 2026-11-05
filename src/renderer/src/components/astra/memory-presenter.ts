import type { MemoryFields, MemoryScope, Row } from "../../../../shared/astra";

export type MemoryDraft = {
  content: string;
  kind: MemoryScope["kind"];
  scopeId: string;
  tags: string;
  expires: string;
};
export type ProposalEdit = {
  draft: MemoryDraft;
  version: number;
  hash: string;
};
export const blankMemoryDraft = (): MemoryDraft => ({
  content: "",
  kind: "personal",
  scopeId: "",
  tags: "",
  expires: "",
});
export const draftFromMemory = (row: Row): MemoryDraft => ({
  content: row.content || "",
  kind: row.scope?.kind || "personal",
  scopeId: row.scope?.id || "",
  tags: (row.topic_tags || []).join(", "),
  expires: row.expires_at || "",
});

export function memoryFields(draft: MemoryDraft): MemoryFields {
  if (!draft.content.trim()) throw new Error("先写下你希望 Astra 记住的内容");
  if (draft.kind !== "personal" && !draft.scopeId.trim())
    throw new Error("请填写主题或选择已授权项目");
  const tags = draft.tags
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter(Boolean);
  if (tags.length > 8 || tags.some((tag) => tag.length > 40))
    throw new Error("最多填写 8 个标签，每个不超过 40 字");
  if (
    draft.expires &&
    (!Number.isFinite(Date.parse(draft.expires)) ||
      !/(Z|[+-]\d\d:\d\d)$/.test(draft.expires))
  )
    throw new Error("到期时间无效，请填写带时区的日期时间，或留空");
  return {
    content: draft.content.trim(),
    scope:
      draft.kind === "personal"
        ? { kind: "personal" }
        : { kind: draft.kind, id: draft.scopeId.trim() },
    topic_tags: tags,
    expires_at: draft.expires ? new Date(draft.expires).toISOString() : null,
  };
}

export const memoryKindLabel = (row: Row): string =>
  row.type === "summary"
    ? "摘要"
    : row.type === "preference"
      ? "个人偏好"
      : "已保存内容";
export function memorySourceLabel(row: Row): string {
  const kind = row.source_kind || row.source;
  return (
    (
      {
        manual: "由你填写",
        user_message: "来自你的发言",
        auto_user_statement: "从你的聊天中自动提取",
        chat_summary: "来自所选聊天",
        model_proposal: "Astra 的建议",
        legacy_confirmed: "早期保存的记忆",
        legacy_proposal: "早期待确认内容",
      } as Record<string, string>
    )[kind] || "来源未完整记录"
  );
}
export function memoryScopeLabel(row: Row, projects: Row[] = []): string {
  if (row.scope?.kind === "topic") return `主题：${row.scope.id}`;
  if (row.scope?.kind === "project")
    return `项目：${projects.find((project) => project.id === row.scope.id)?.label || "指定项目"}`;
  return "相关对话中使用";
}
export function memoryMatchesQuery(
  row: Row,
  query: string,
  projects: Row[] = [],
): boolean {
  const haystack = [
    row.content,
    ...(row.topic_tags || []),
    row.source_kind || "",
    memoryKindLabel(row),
    memorySourceLabel(row),
    memoryScopeLabel(row, projects),
  ]
    .join(" ")
    .toLocaleLowerCase();
  return haystack.includes(query.trim().toLocaleLowerCase());
}
export function proposalPreviewState(row: Row, edit?: ProposalEdit) {
  const hasBinding =
    Number.isSafeInteger(row.version) &&
    row.version >= 1 &&
    typeof row.content_hash === "string" &&
    /^[a-f0-9]{64}$/.test(row.content_hash);
  return {
    hasBinding,
    stale: Boolean(
      edit && (edit.version !== row.version || edit.hash !== row.content_hash),
    ),
    changed: Boolean(
      edit &&
        JSON.stringify(edit.draft) !== JSON.stringify(draftFromMemory(row)),
    ),
  };
}
