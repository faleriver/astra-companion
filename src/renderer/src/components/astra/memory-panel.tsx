import { useEffect, useState } from "react";
import type { AstraState, Result, Row } from "../../../../shared/astra";
import { useGenerationSession } from "@/hooks/utils/use-generation-session";
import { generationSession } from "@/utils/generation-session";
import { wsService } from "@/services/websocket-service";
import { useVAD } from "@/context/vad-context";
import { useSessionMemory } from "@/hooks/utils/use-session-memory";
import {
  blankMemoryDraft,
  draftFromMemory,
  memoryFields,
  memoryKindLabel,
  memorySourceLabel,
  memoryScopeLabel,
  memoryMatchesQuery,
  proposalPreviewState,
  type MemoryDraft,
  type ProposalEdit,
} from "./memory-presenter";
import "./memory-panel.css";

interface Props {
  state: AstraState;
  busy: boolean;
  run(promise: Promise<Result>): Promise<void>;
}
const stamp = (value: unknown) =>
  typeof value === "string" && value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString("zh-CN")
    : "未设置";

function Metadata({ row, projects }: { row: Row; projects: Row[] }) {
  return (
    <>
      <div className="memory-meta">
        <span>{memorySourceLabel(row)}</span>
        <span>{memoryScopeLabel(row, projects)}</span>
        {row.expires_at && <span>保留至 {stamp(row.expires_at)}</span>}
      </div>
      {row.type === "summary" && (
        <p className="memory-summary-note">摘要保留原始陈述，内容仍需核实。</p>
      )}
      <details className="memory-details">
        <summary>查看来源与详细信息</summary>
        <dl>
          <div>
            <dt>类别</dt>
            <dd>{memoryKindLabel(row)}</dd>
          </div>
          <div>
            <dt>适用范围</dt>
            <dd>{memoryScopeLabel(row, projects)}</dd>
          </div>
          <div>
            <dt>标签</dt>
            <dd>{(row.topic_tags || []).join("、") || "未添加"}</dd>
          </div>
          <div>
            <dt>到期时间</dt>
            <dd>{stamp(row.expires_at)}</dd>
          </div>
          <div>
            <dt>存储位置</dt>
            <dd>仅本机</dd>
          </div>
        </dl>
        <details>
          <summary>技术详情</summary>
          <small>
            记录标识：{row.id}
            <br />
            版本：{row.version ?? "旧记录"}
            <br />
            来源类型：{row.source_kind || row.source || "未报告"}
            <br />
            来源状态：{row.source_status || "未报告"}
            <br />
            来源标识：
            {typeof row.source_ref === "string"
              ? row.source_ref
              : row.source_ref
                ? JSON.stringify(row.source_ref)
                : "无"}
            <br />
            作用域：{row.scope?.kind || "personal"} {row.scope?.id || ""}
            <br />
            依赖：
            {(row.dependency_ids || [])
              .map((item: Row) => `${item.id}@${item.version}`)
              .join("、") || "无"}
            <br />
            {row.content_hash && (
              <>
                内容校验：{row.content_hash}
                <br />
              </>
            )}
            不允许云端使用
          </small>
        </details>
      </details>
    </>
  );
}

function DraftFields({
  draft,
  onChange,
  projects,
  label,
  placeholder,
}: {
  draft: MemoryDraft;
  onChange(value: MemoryDraft): void;
  projects: Row[];
  label: string;
  placeholder?: string;
}) {
  return (
    <>
      <textarea
        aria-label={label}
        placeholder={placeholder}
        maxLength={4000}
        value={draft.content}
        onChange={(event) =>
          onChange({ ...draft, content: event.target.value })
        }
      />
      <details className="memory-details">
        <summary>更多选项：使用范围、标签和有效期</summary>
        <label>
          适用范围
          <select
            aria-label="记忆作用域"
            value={draft.kind}
            onChange={(event) =>
              onChange({
                ...draft,
                kind: event.target.value as MemoryDraft["kind"],
                scopeId: "",
              })
            }
          >
            <option value="personal">相关对话</option>
            <option value="topic">指定主题</option>
            <option value="project">已授权项目</option>
          </select>
        </label>
        {draft.kind === "topic" && (
          <label>
            主题
            <input
              aria-label="记忆主题"
              placeholder="例如 Java 学习"
              maxLength={128}
              value={draft.scopeId}
              onChange={(event) =>
                onChange({ ...draft, scopeId: event.target.value })
              }
            />
          </label>
        )}
        {draft.kind === "project" && (
          <label>
            项目
            <select
              aria-label="记忆项目"
              value={draft.scopeId}
              onChange={(event) =>
                onChange({ ...draft, scopeId: event.target.value })
              }
            >
              <option value="">请选择已授权项目</option>
              {draft.scopeId &&
                !projects.some((project) => project.id === draft.scopeId) && (
                  <option value={draft.scopeId}>原项目（当前未授权）</option>
                )}
              {projects.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.label || row.id}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          标签
          <input
            aria-label="记忆标签"
            placeholder="用逗号分隔，例如 Go, 学习习惯"
            maxLength={320}
            value={draft.tags}
            onChange={(event) =>
              onChange({ ...draft, tags: event.target.value })
            }
          />
        </label>
        <label>
          到期时间（可留空）
          <input
            aria-label="记忆到期时间"
            placeholder="例如 2026-12-01T20:00:00+08:00"
            maxLength={40}
            value={draft.expires}
            onChange={(event) =>
              onChange({ ...draft, expires: event.target.value })
            }
          />
        </label>
        <small>留空会一直保留，直到你删除；填写时请包含时区。</small>
      </details>
    </>
  );
}

export default function MemoryPanel({ state, busy, run }: Props) {
  const api = window.astra!;
  const session = useGenerationSession();
  const { micOn } = useVAD();
  const chatPreferences = useSessionMemory();
  const [draft, setDraft] = useState<MemoryDraft>(blankMemoryDraft);
  const [type, setType] = useState<"preference" | "summary">("preference");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "preference" | "summary">("all");
  const [view, setView] = useState<"saved" | "pending">(
    state.memory_proposals.some((row) => row.status === "pending")
      ? "pending"
      : "saved",
  );
  const [composerOpen, setComposerOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState("");
  const [replacement, setReplacement] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [edits, setEdits] = useState<Record<string, ProposalEdit>>({});
  const [correction, setCorrection] = useState<{
    id: string;
    version: number;
    draft: MemoryDraft;
  } | null>(null);
  const feature =
    state.mt1_memory_enabled === true &&
    session.features.enabled &&
    session.features.memory_enabled;
  const writable = feature && state.settings.enable_memory === true;
  const chatWritable =
    writable &&
    chatPreferences.confirmed &&
    !chatPreferences.pending &&
    !chatPreferences.blocked &&
    chatPreferences.allow_proposals;
  const pending = state.memory_proposals.filter(
    (row) => row.status === "pending",
  );
  const users = session.transcript.filter((row) => row.role === "user");
  const visibleMemories = state.memories.filter(
    (row) =>
      (filter === "all" || row.type === filter) &&
      memoryMatchesQuery(row, query, state.projects),
  );

  useEffect(() => {
    const available = new Set(
      state.memory_proposals
        .filter((row) => row.status === "pending")
        .map((row) => row.id),
    );
    setEdits((old) =>
      Object.fromEntries(
        Object.entries(old).filter(([key]) => available.has(key)),
      ),
    );
  }, [state.memory_proposals]);
  useEffect(() => {
    const available = new Set(session.transcript.map((row) => row.message_id));
    setSelected((old) => old.filter((key) => available.has(key)));
    setSelectedUser((old) => (available.has(old) ? old : ""));
  }, [session.transcript]);
  useEffect(() => {
    if (session.candidate) setView("pending");
  }, [session.candidate?.proposal_id, session.candidate?.version]);
  const click = (event: React.MouseEvent, task: () => void) => {
    if (event.isTrusted && !busy) {
      setError("");
      try {
        task();
      } catch (problem) {
        setError(problem instanceof Error ? problem.message : "操作未完成");
      }
    }
  };
  const act = (promise: Promise<Result>, success?: () => void) =>
    void run(
      promise.then((result) => {
        if (result.ok) success?.();
        return result;
      }),
    );
  const remember = () => {
    if (
      !selectedUser ||
      !chatWritable ||
      wsService.getCurrentState() !== "OPEN"
    )
      return;
    const requestId = crypto.randomUUID();
    generationSession.trackCandidateOperation(requestId);
    if (
      !wsService.sendMessage({
        type: "remember-input",
        request_id: requestId,
        selected_message_id: selectedUser,
      })
    ) {
      setError("对话连接已断开，请重连后再试。");
      return;
    }
    setView("pending");
  };
  const summarize = () => {
    if (
      !selected.length ||
      selected.length > 20 ||
      !chatWritable ||
      micOn ||
      wsService.getCurrentState() !== "OPEN"
    )
      return;
    const request = generationSession.begin(crypto.randomUUID(), "summary");
    window.dispatchEvent(new Event("astra-stop-audio"));
    if (
      !wsService.sendMessage({
        type: "summary-input",
        request_id: request.request_id,
        selected_message_ids: selected,
      })
    ) {
      generationSession.failed("BACKEND_OFFLINE");
      setError("对话连接已断开，请重连后再试。");
      return;
    }
    setView("pending");
  };
  const forgetEdit = (id: string) =>
    setEdits((old) => {
      const next = { ...old };
      delete next[id];
      return next;
    });

  return (
    <div className="memory-workspace">
      <section className="memory-intro">
        <div className="memory-heading">
          <div>
            <h3>记忆与偏好</h3>
            <p>Astra 可以在相关对话中参考已保存的偏好。</p>
          </div>
          <span className={`memory-state-badge ${writable ? "enabled" : ""}`}>
            {!feature ? "暂不可用" : writable ? "已开启" : "已关闭"}
          </span>
        </div>
        <label className="memory-switch-row">
          <span>
            <strong>使用长期记忆</strong>
            <small>开启后可以保存记忆，并在相关对话中使用。</small>
          </span>
          <input
            role="switch"
            aria-label="使用长期记忆"
            type="checkbox"
            checked={Boolean(state.settings.enable_memory)}
            disabled={busy || (!feature && !state.settings.enable_memory)}
            onChange={(event) => {
              if (event.nativeEvent.isTrusted)
                act(
                  api.updateSettings({ enable_memory: event.target.checked }),
                );
            }}
          />
        </label>
        <label className="memory-switch-row">
          <span>
            <strong>从聊天中自动记住偏好</strong>
            <small id="astra-auto-memory-help">
              {!feature
                ? "自动保存服务暂不可用。"
                : writable
                  ? "保存后会通知你，可撤销或到记忆列表更正。手动添加和摘要仍需确认。"
                  : state.settings.auto_memory_enabled === true
                  ? "自动保存已暂停。再次开启长期记忆时，会恢复这项设置。"
                  : "先开启长期记忆，才能使用自动保存。"}
            </small>
          </span>
          <input
            role="switch"
            aria-label="从聊天中自动记住偏好"
            aria-describedby="astra-auto-memory-help"
            type="checkbox"
            checked={writable && state.settings.auto_memory_enabled === true}
            disabled={busy || !writable}
            onChange={(event) => {
              if (event.nativeEvent.isTrusted && writable && !busy)
                act(api.updateSettings({ auto_memory_enabled: event.target.checked }));
            }}
          />
        </label>
        {!feature && (
          <p className="memory-inline-note">
            记忆功能当前不可用，已保存内容仍可查看和管理。
          </p>
        )}
        {!writable && feature && (
          <p className="memory-inline-note">
            开启后才能新增或使用记忆。现有内容会保留。
          </p>
        )}
        <details className="memory-details">
          <summary>关闭或删除后会怎样？</summary>
          <p>
            关闭后，Astra
            不再参考已保存记忆，也不再保存新内容。删除会让该记录及依赖它的旧摘要失效；聊天记录、导出文件和备份需要分别管理。
          </p>
          <p>记忆不会授予文件、命令或管理员权限。</p>
        </details>
      </section>
      {error && (
        <p className="memory-error" role="alert">
          {error}
        </p>
      )}
      <div className="memory-toolbar">
        <div className="memory-tabs" role="tablist" aria-label="记忆列表">
          <button
            role="tab"
            aria-selected={view === "saved"}
            className={view === "saved" ? "selected" : ""}
            onClick={() => setView("saved")}
          >
            已保存 <span>{state.memories.length}</span>
          </button>
          <button
            role="tab"
            aria-selected={view === "pending"}
            className={view === "pending" ? "selected" : ""}
            onClick={() => setView("pending")}
          >
            待确认 <span>{pending.length}</span>
          </button>
        </div>
        <button
          className="memory-primary"
          aria-expanded={composerOpen}
          onClick={() => setComposerOpen(!composerOpen)}
        >
          {composerOpen ? "收起" : "＋ 新增记忆"}
        </button>
      </div>

      {composerOpen && (
        <section className="memory-compose">
          <h3>你希望 Astra 记住什么？</h3>
          <p>例如：“学习时请先举例，再解释原理。”</p>
          <DraftFields
            draft={draft}
            onChange={setDraft}
            projects={state.projects}
            label="手工记忆候选内容"
            placeholder="写下一条偏好或希望保留的信息…"
          />
          <details className="memory-details">
            <summary>类别与替换旧记录</summary>
            <select
              aria-label="记忆类型"
              value={type}
              onChange={(event) => {
                setType(event.target.value as typeof type);
                setReplacement("");
              }}
            >
              <option value="preference">个人偏好</option>
              <option value="summary">手写摘要</option>
            </select>
            <select
              aria-label="明确选择要替代的旧记忆"
              value={replacement}
              onChange={(event) => setReplacement(event.target.value)}
            >
              <option value="">保留现有记录，另存一条</option>
              {state.memories
                .filter((row) => row.type === type)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    替换：{row.content.slice(0, 70)}
                  </option>
                ))}
            </select>
          </details>
          <div className="astra-row">
            <button
              className="memory-primary"
              disabled={!writable || !draft.content.trim() || busy}
              onClick={(event) =>
                click(event, () =>
                  act(
                    api.proposeMemory({
                      type,
                      ...memoryFields(draft),
                      ...(replacement ? { replacement_for: replacement } : {}),
                    }),
                    () => {
                      setDraft(blankMemoryDraft());
                      setReplacement("");
                      setView("pending");
                      setComposerOpen(false);
                    },
                  ),
                )
              }
            >
              预览后再保存
            </button>
            <button onClick={() => setComposerOpen(false)}>取消</button>
          </div>
          <small>这一步只会创建待确认内容，还没有加入长期记忆。</small>
        </section>
      )}

      {view === "pending" && (
        <section className="memory-list" aria-label="待确认记忆">
          <div className="memory-list-heading">
            <h3>确认后才会记住</h3>
            <p>检查内容是否准确，也可以先修改或选择不保存。</p>
          </div>
          {pending.length === 0 && (
            <div className="memory-empty">
              <strong>没有等待确认的内容</strong>
              <p>新增记忆或选择聊天内容后，可以在这里预览。</p>
            </div>
          )}
          {pending.map((row) => {
            const binding = {
              proposal_id: row.id,
              expected_version: row.version,
              content_hash: row.content_hash,
            };
            const edit = edits[row.id];
            const { stale, changed, hasBinding } = proposalPreviewState(
              row,
              edit,
            );
            return (
              <article
                className="memory-card memory-pending-card"
                key={`${row.id}:${row.version}`}
              >
                <div className="memory-card-heading">
                  <span className="memory-kind">{memoryKindLabel(row)}</span>
                  <span className="memory-pending-badge">尚未保存</span>
                </div>
                <DraftFields
                  draft={edit?.draft || draftFromMemory(row)}
                  onChange={(value) =>
                    setEdits((old) => ({
                      ...old,
                      [row.id]: {
                        draft: value,
                        version: old[row.id]?.version ?? row.version,
                        hash: old[row.id]?.hash ?? row.content_hash,
                      },
                    }))
                  }
                  projects={state.projects}
                  label={`候选 ${row.id} 编辑预览`}
                />
                <Metadata row={row} projects={state.projects} />
                <small>
                  请在 {stamp(row.preview_expires_at)}{" "}
                  前确认，过期后需要重新添加。
                </small>
                {stale && (
                  <p className="memory-error" role="alert">
                    内容已被更新，请放弃旧编辑，重新预览后再确认。
                  </p>
                )}
                {changed && !stale && (
                  <p className="memory-inline-note">
                    你修改了内容。请先更新预览，再确认保存。
                  </p>
                )}
                {row.conflicts?.length > 0 && (
                  <details className="memory-details" open>
                    <summary>与你已有的记忆可能重复</summary>
                    {row.conflicts.map((old: Row) => (
                      <p key={old.id}>{old.content}</p>
                    ))}
                  </details>
                )}
                <div className="astra-row">
                  {changed && !stale && (
                    <button
                      disabled={!writable || busy}
                      onClick={(event) =>
                        click(event, () =>
                          act(
                            api.updateMemoryProposal({
                              proposal_id: row.id,
                              expected_version: edit.version,
                              content_hash: edit.hash,
                              ...memoryFields(edit.draft),
                            }),
                            () => forgetEdit(row.id),
                          ),
                        )
                      }
                    >
                      更新预览
                    </button>
                  )}
                  {edit && (
                    <button onClick={() => forgetEdit(row.id)}>
                      放弃本地编辑
                    </button>
                  )}
                  <button
                    className="memory-primary"
                    disabled={
                      !writable || busy || changed || stale || !hasBinding
                    }
                    onClick={(event) =>
                      click(event, () =>
                        act(api.acceptMemory(binding), () =>
                          generationSession.clearCandidate(),
                        ),
                      )
                    }
                  >
                    确认保存
                  </button>
                  <button
                    disabled={busy || !hasBinding}
                    onClick={(event) =>
                      click(event, () =>
                        act(api.rejectMemory(binding), () =>
                          generationSession.clearCandidate(),
                        ),
                      )
                    }
                  >
                    不保存
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {view === "saved" && (
        <section className="memory-list" aria-label="已保存记忆">
          <input
            className="memory-search"
            aria-label="搜索已采纳记忆"
            placeholder="搜索记忆、标签或来源"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="memory-filter" role="group" aria-label="筛选记忆类别">
            {(["all", "preference", "summary"] as const).map((value, index) => (
              <button
                key={value}
                className={filter === value ? "selected" : ""}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {["全部", "个人偏好", "摘要"][index]}
              </button>
            ))}
          </div>
          {visibleMemories.length === 0 && (
            <div className="memory-empty">
              <strong>
                {state.memories.length
                  ? "没有找到相关记忆"
                  : "Astra 还没有保存任何记忆"}
              </strong>
              <p>
                {state.memories.length
                  ? "换个关键词或类别再试试。"
                  : "可以添加一条偏好，或从下方选择你说过的话。"}
              </p>
            </div>
          )}
          {visibleMemories.map((row) => (
            <article className="memory-card" key={row.id}>
              <div className="memory-card-heading">
                <span className="memory-kind">{memoryKindLabel(row)}</span>
              </div>
              <p className="memory-content">{row.content}</p>
              <Metadata row={row} projects={state.projects} />
              {correction && correction.id === row.id ? (
                <div className="memory-correction">
                  <h4>更正这条记忆</h4>
                  <DraftFields
                    draft={correction.draft}
                    onChange={(value) =>
                      setCorrection({ ...correction, draft: value })
                    }
                    projects={state.projects}
                    label="更正后的记忆内容"
                  />
                  <div className="astra-row">
                    <button
                      className="memory-primary"
                      disabled={!writable || busy}
                      onClick={(event) =>
                        click(event, () =>
                          act(
                            api.updateMemory({
                              memory_id: correction.id,
                              expected_version: correction.version,
                              ...memoryFields(correction.draft),
                            }),
                            () => setCorrection(null),
                          ),
                        )
                      }
                    >
                      核对并保存更正…
                    </button>
                    <button onClick={() => setCorrection(null)}>取消</button>
                  </div>
                  <small>
                    系统会再展示新旧内容。确认后，旧版本及其相关摘要将失效。
                  </small>
                </div>
              ) : (
                <div className="astra-row memory-card-actions">
                  <button
                    disabled={!writable || busy}
                    onClick={(event) =>
                      click(event, () =>
                        setCorrection({
                          id: row.id,
                          version: row.version,
                          draft: draftFromMemory(row),
                        }),
                      )
                    }
                  >
                    更正
                  </button>
                  <button
                    className="danger"
                    disabled={busy}
                    onClick={(event) =>
                      click(event, () => {
                        if (
                          window.confirm(
                            "删除这条记忆？Astra 将不再使用它。聊天记录、导出文件和备份会保留。",
                          )
                        )
                          act(
                            api.deleteMemory({
                              memory_id: row.id,
                              expected_version: row.version,
                            }),
                          );
                      })
                    }
                  >
                    删除
                  </button>
                </div>
              )}
            </article>
          ))}
          <div className="memory-export">
            <small>
              已保存 {state.memories.length} 条 · 可查看来源、更正或删除
            </small>
            <button
              disabled={busy}
              onClick={(event) => click(event, () => act(api.exportMemory()))}
            >
              导出记忆…
            </button>
          </div>
        </section>
      )}

      <section className="memory-chat-tools">
        <details>
          <summary>从当前聊天添加记忆</summary>
          {writable && !chatWritable && (
            <p className="memory-inline-note">
              {chatPreferences.confirmed && !chatPreferences.allow_proposals
                ? "本聊天已暂停提出记忆候选，可在聊天输入区的记忆设置中恢复。"
                : chatPreferences.pending
                  ? "正在确认本聊天的记忆设置，请稍候。"
                  : "本聊天的记忆设置尚未确认，请在聊天输入区重试。"}
            </p>
          )}
          <div className="memory-chat-tool">
            <h4>记住我说过的话</h4>
            <select
              aria-label="选择要记住的本人消息"
              value={selectedUser}
              onChange={(event) => setSelectedUser(event.target.value)}
            >
              <option value="">选择你在当前聊天中说过的话</option>
              {users.map((row) => (
                <option key={row.message_id} value={row.message_id}>
                  {row.content.slice(0, 80)}
                </option>
              ))}
            </select>
            {selectedUser && (
              <p className="memory-selected-message">
                {users.find((row) => row.message_id === selectedUser)?.content}
              </p>
            )}
            <button
              disabled={!chatWritable || !selectedUser || busy}
              onClick={(event) => click(event, remember)}
            >
              预览选中的内容
            </button>
            <small>只选择你的原话，不会自动保存整个聊天。</small>
          </div>
          <div className="memory-chat-tool">
            <h4>保存所选聊天的摘要</h4>
            <p>勾选要总结的消息，最多 20 条；结果还会请你编辑和确认。</p>
            {session.transcript.length === 0 && (
              <p className="memory-inline-note">当前还没有可选择的聊天消息。</p>
            )}
            <div className="memory-transcript">
              {session.transcript.map((row) => (
                <article key={row.message_id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.includes(row.message_id)}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSelected((old) =>
                          checked
                            ? old.length < 20
                              ? [...old, row.message_id]
                              : old
                            : old.filter((key) => key !== row.message_id),
                        );
                      }}
                    />
                    {row.role === "user" ? "你说的话" : "Astra 的回复 · 未核实"}
                  </label>
                  <details>
                    <summary>{row.content.slice(0, 100)}</summary>
                    <p>{row.content}</p>
                    <small>消息标识：{row.message_id}</small>
                  </details>
                </article>
              ))}
            </div>
            <button
              disabled={
                !chatWritable ||
                !selected.length ||
                busy ||
                micOn ||
                generationSession.isBusy()
              }
              onClick={(event) => click(event, summarize)}
            >
              预览 {selected.length} 条消息的摘要
            </button>
            <small>
              只处理你选的消息。摘要不会自动成为经过验证的事实，也不会自动保存。
            </small>
          </div>
        </details>
      </section>
    </div>
  );
}
