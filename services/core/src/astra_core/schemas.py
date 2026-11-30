from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Text = Annotated[str, StringConstraints(min_length=1, max_length=500)]
ID = Annotated[str, StringConstraints(min_length=1, max_length=100)]
CompanionStyle = Literal["professional", "warm", "close"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Empty(Strict):
    pass


class Request(Strict):
    action: Annotated[str, StringConstraints(max_length=80)]
    params: dict = Field(default_factory=dict)


class ToolRequest(Strict):
    name: Annotated[str, StringConstraints(max_length=80)]
    arguments: dict = Field(default_factory=dict)


class Grant(Strict):
    path: Annotated[str, StringConstraints(min_length=1, max_length=4096)]
    label: Text = "Project"


class RootID(Strict):
    root_id: ID


class Settings(Strict):
    enable_memory: bool | None = None
    auto_memory_enabled: bool | None = None
    companion_style: CompanionStyle | None = None
    auto_web_search: bool | None = None
    voice_enabled: bool | None = None
    cloud_enabled: Literal[False] | None = None
    allow_project_content_to_cloud: Literal[False] | None = None


class TodoCreate(Strict):
    title: Text
    due_at: str | None = Field(default=None, max_length=64)
    idempotency_key: ID | None = None


class TodoID(Strict):
    todo_id: ID


class TodoUpdate(TodoID):
    title: Text | None = None
    due_at: str | None = Field(default=None, max_length=64)


class Reminder(Strict):
    title: Text
    notify_at: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    idempotency_key: ID | None = None


class ReminderID(Strict):
    reminder_id: ID


class Focus(Strict):
    mode: Literal["work", "rest", "off"]


class MemoryScope(Strict):
    kind: Literal["personal", "topic", "project"] = "personal"
    id: ID | None = None


class MemoryDependency(Strict):
    id: ID
    version: int = Field(ge=1)


class MemoryProposal(Strict):
    type: Literal["preference", "summary"]
    content: Annotated[str, StringConstraints(min_length=1, max_length=4000)]
    source: Annotated[str, StringConstraints(min_length=1, max_length=100)] = "user"
    scope: MemoryScope = Field(default_factory=MemoryScope)
    topic_tags: list[Annotated[str, StringConstraints(min_length=1, max_length=40)]] = Field(default_factory=list, max_length=8)
    expires_at: str | None = Field(default=None, max_length=64)
    replacement_for: ID | None = None


class ToolMemoryProposal(Strict):
    type: Literal["preference", "summary"]
    content: Annotated[str, StringConstraints(min_length=1, max_length=4000)]
    source: Annotated[str, StringConstraints(min_length=1, max_length=100)] = "model_proposal"


class ProposalID(Strict):
    proposal_id: ID
    expected_version: int | None = Field(default=None, ge=1)
    content_hash: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")] | None = None


class ProposalUpdate(ProposalID):
    content: Annotated[str, StringConstraints(min_length=1, max_length=4000)] | None = None
    scope: MemoryScope | None = None
    topic_tags: list[Annotated[str, StringConstraints(min_length=1, max_length=40)]] | None = Field(default=None, max_length=8)
    expires_at: str | None = Field(default=None, max_length=64)


class MemoryID(Strict):
    memory_id: ID
    expected_version: int | None = Field(default=None, ge=1)


class MemoryUpdate(MemoryID):
    content: Annotated[str, StringConstraints(min_length=1, max_length=4000)]
    scope: MemoryScope | None = None
    topic_tags: list[Annotated[str, StringConstraints(min_length=1, max_length=40)]] | None = Field(default=None, max_length=8)
    expires_at: str | None = Field(default=None, max_length=64)


class MemoryBundleRequest(Strict):
    query: Annotated[str, StringConstraints(max_length=6000)]
    session_id: ID
    topic_tags: list[Annotated[str, StringConstraints(min_length=1, max_length=40)]] = Field(default_factory=list, max_length=8)
    project_ids: list[ID] = Field(default_factory=list, max_length=8)
    budget_tokens: int = Field(default=384, ge=0, le=512)


class MemorySourceMessage(Strict):
    id: ID
    kind: Literal["user_statement", "assistant_final_unverified", "verified_tool_result"]
    receipt_id: ID | None = None


class MemorySourceRequest(Strict):
    source_kind: Literal["user_message", "chat_summary"]
    session_id: ID
    request_id: ID
    message_refs: list[MemorySourceMessage] = Field(min_length=1, max_length=40)
    selection_hash: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")]
    content_hash: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")] | None = None
    scope: MemoryScope = Field(default_factory=MemoryScope)
    topic_tags: list[Annotated[str, StringConstraints(min_length=1, max_length=40)]] = Field(default_factory=list, max_length=8)
    dependency_ids: list[MemoryDependency] = Field(default_factory=list, max_length=16)


class MemoryTicketID(Strict):
    ticket_id: ID


class MemoryDraft(MemoryTicketID):
    content: Annotated[str, StringConstraints(min_length=1, max_length=4000)]


class AutoMemorySource(Strict):
    session_id: ID
    request_id: ID
    message_id: ID
    text: Annotated[str, StringConstraints(min_length=1, max_length=4000)]
    expected_memory_revision: int = Field(ge=0)


class AutoMemorySave(MemoryTicketID):
    quote: Annotated[str, StringConstraints(min_length=1, max_length=400)]
    topic_tags: list[Annotated[str, StringConstraints(min_length=1, max_length=40)]] = Field(default_factory=list, max_length=8)


class AutoMemoryItem(Strict):
    type: Literal["preference", "summary"] = "summary"
    content: Annotated[str, StringConstraints(min_length=2, max_length=240)]
    topic_tags: list[Annotated[str, StringConstraints(min_length=1, max_length=32)]] = Field(default_factory=list, max_length=6)
    replace_id: ID | None = None


class AutoMemoryReflect(Strict):
    session_id: ID
    request_id: ID
    expected_memory_revision: int = Field(ge=0)
    dialogue_style: Annotated[str, StringConstraints(max_length=320)] | None = None
    dialogue_style_traits: list[Annotated[str, StringConstraints(min_length=1, max_length=40)]] = Field(default_factory=list, max_length=6)
    memories: list[AutoMemoryItem] = Field(default_factory=list, max_length=5)
    turns_observed_delta: int = Field(default=1, ge=1, le=50)


class Approval(Strict):
    request_id: ID
    approve: bool
    params_hash: Annotated[str, StringConstraints(min_length=64, max_length=64)] | None = None


class ServiceID(Strict):
    service_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.@-]{0,100}\.service$")]


class ServiceAllow(ServiceID):
    enabled: bool = True


class ServiceLogs(ServiceID):
    lines: int = Field(default=30, ge=1, le=100)


class AppID(Strict):
    app_id: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,150}\.desktop$")]


class AppAllow(AppID):
    enabled: bool = True


class Study(Strict):
    topic: Literal["Java", "Go", "408", "C"]
    difficulty: Literal["basic", "intermediate", "advanced"] = "basic"
    count: int = Field(default=5, ge=1, le=5)


class StudySubmit(Strict):
    session_id: ID
    answers: list[Annotated[str, StringConstraints(max_length=4000)]] = Field(min_length=1, max_length=5)


class ProjectList(RootID):
    rel_path: Annotated[str, StringConstraints(max_length=4096)] = ""
    limit: int = Field(default=100, ge=1, le=200)


class ProjectRead(RootID):
    rel_path: Annotated[str, StringConstraints(min_length=1, max_length=4096)]
    line_start: int = Field(default=1, ge=1, le=1000000)
    line_count: int = Field(default=100, ge=1, le=300)


class ProjectSearch(RootID):
    pattern: Annotated[str, StringConstraints(min_length=1, max_length=200)]
    glob: Annotated[str, StringConstraints(min_length=1, max_length=100)] = "*"


class HostPath(Strict):
    path: Annotated[str, StringConstraints(min_length=1, max_length=4096, pattern=r"^/")]
    as_root: bool = False


class HostList(HostPath):
    limit: int = Field(default=100, ge=1, le=200)


class HostRead(HostPath):
    offset: int = Field(default=0, ge=0, le=1024**4)
    max_bytes: int = Field(default=16384, ge=1, le=32768)


class HostWrite(HostPath):
    content: Annotated[str, StringConstraints(max_length=131072)]
    create: bool = False
    overwrite: bool = False
    mkdirs: bool = True
    expected_sha256: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{64}$")] | None = None


class HostEdit(HostPath):
    old_text: Annotated[str, StringConstraints(min_length=1, max_length=65536)]
    new_text: Annotated[str, StringConstraints(max_length=131072)]
    replace_all: bool = False


class HostSearch(HostPath):
    pattern: Annotated[str, StringConstraints(max_length=300)] = ""
    glob: Annotated[str, StringConstraints(min_length=1, max_length=100)] = "*"
    max_results: int = Field(default=60, ge=1, le=150)


class HostExec(Strict):
    command: Annotated[str, StringConstraints(min_length=1, max_length=24000)]
    cwd: Annotated[str, StringConstraints(min_length=1, max_length=4096, pattern=r"^/")] | None = None
    timeout_seconds: int = Field(default=60, ge=1, le=300)
    as_root: bool = False


class WebSearch(Strict):
    query: Annotated[str, StringConstraints(min_length=1, max_length=280)]
    max_results: int = Field(default=5, ge=1, le=5)
    fetch_top: int = Field(default=0, ge=0, le=3)


class WebFetch(Strict):
    url: Annotated[str, StringConstraints(min_length=8, max_length=2048)]
    max_chars: int = Field(default=2200, ge=200, le=3200)


class TodoList(Strict):
    status: Literal["pending", "completed", "all"] = "all"


UI_SCHEMAS = {
    "web.search": WebSearch,
    "host.list": HostList, "host.read": HostRead, "host.search": HostSearch,
    "host.write": HostWrite, "host.edit": HostEdit, "host.exec": HostExec,
    "host.admin.start": Empty, "host.admin.stop": Empty, "host.cancel": Empty,
    "system.snapshot": Empty, "service.status": ServiceID, "service.logs": ServiceLogs,
    "app.launch": AppID,
    "project.grant": Grant, "project.revoke": RootID, "settings.update": Settings,
    "todo.create": TodoCreate, "todo.update": TodoUpdate, "todo.complete": TodoID,
    "todo.delete": TodoID, "reminder.create": Reminder, "reminder.cancel": ReminderID,
    "focus.set": Focus, "memory.propose": MemoryProposal, "memory.accept": ProposalID,
    "memory.update": MemoryUpdate, "memory.delete": MemoryID, "memory.export": Empty,
    "memory.reject": ProposalID,
    "memory.proposal.update": ProposalUpdate,
    "memory.reset_auto": Empty,
    "approval.resolve": Approval, "service.allow": ServiceAllow, "app.allow": AppAllow,
    "study.create": Study, "study.submit": StudySubmit,
}

TOOL_SCHEMAS = {
    "web_search": WebSearch,
    "web_fetch": WebFetch,
    "host_access_status": Empty, "host_last_result": Empty,
    "host_list": HostList, "host_read": HostRead, "host_search": HostSearch,
    "host_write": HostWrite, "host_edit": HostEdit, "host_exec": HostExec,
    "project_roots": Empty,
    "system_snapshot": Empty, "project_list": ProjectList, "project_read": ProjectRead,
    "project_search": ProjectSearch, "service_status": ServiceID, "service_logs": ServiceLogs,
    "app_launch": AppID, "todo_list": TodoList, "todo_create": TodoCreate,
    "todo_complete": TodoID, "todo_delete": TodoID, "reminder_create": Reminder,
    "reminder_cancel": ReminderID, "focus_set": Focus, "memory_propose": ToolMemoryProposal,
    "memory_list": Empty, "memory_delete": MemoryID, "study_quiz": Study,
    "study_submit": StudySubmit,
}

TOOL_R2 = {
    "todo_create": "todo.create", "todo_complete": "todo.complete", "todo_delete": "todo.delete",
    "reminder_create": "reminder.create", "reminder_cancel": "reminder.cancel",
    "focus_set": "focus.set", "memory_delete": "memory.delete", "app_launch": "app.launch",
}
