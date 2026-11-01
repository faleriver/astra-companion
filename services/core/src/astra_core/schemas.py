from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Text = Annotated[str, StringConstraints(min_length=1, max_length=500)]
ID = Annotated[str, StringConstraints(min_length=1, max_length=100)]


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


class MemoryProposal(Strict):
    type: Literal["preference", "summary"]
    content: Annotated[str, StringConstraints(min_length=1, max_length=4000)]
    source: Annotated[str, StringConstraints(min_length=1, max_length=100)] = "user"


class ProposalID(Strict):
    proposal_id: ID


class MemoryID(Strict):
    memory_id: ID


class MemoryUpdate(MemoryID):
    content: Annotated[str, StringConstraints(min_length=1, max_length=4000)]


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


class TodoList(Strict):
    status: Literal["pending", "completed", "all"] = "all"


UI_SCHEMAS = {
    "system.snapshot": Empty, "service.status": ServiceID, "service.logs": ServiceLogs,
    "app.launch": AppID,
    "project.grant": Grant, "project.revoke": RootID, "settings.update": Settings,
    "todo.create": TodoCreate, "todo.update": TodoUpdate, "todo.complete": TodoID,
    "todo.delete": TodoID, "reminder.create": Reminder, "reminder.cancel": ReminderID,
    "focus.set": Focus, "memory.propose": MemoryProposal, "memory.accept": ProposalID,
    "memory.update": MemoryUpdate, "memory.delete": MemoryID, "memory.export": Empty,
    "memory.reject": ProposalID,
    "approval.resolve": Approval, "service.allow": ServiceAllow, "app.allow": AppAllow,
    "study.create": Study, "study.submit": StudySubmit,
}

TOOL_SCHEMAS = {
    "project_roots": Empty,
    "system_snapshot": Empty, "project_list": ProjectList, "project_read": ProjectRead,
    "project_search": ProjectSearch, "service_status": ServiceID, "service_logs": ServiceLogs,
    "app_launch": AppID, "todo_list": TodoList, "todo_create": TodoCreate,
    "todo_complete": TodoID, "todo_delete": TodoID, "reminder_create": Reminder,
    "reminder_cancel": ReminderID, "focus_set": Focus, "memory_propose": MemoryProposal,
    "memory_list": Empty, "memory_delete": MemoryID, "study_quiz": Study,
    "study_submit": StudySubmit,
}

TOOL_R2 = {
    "todo_create": "todo.create", "todo_complete": "todo.complete", "todo_delete": "todo.delete",
    "reminder_create": "reminder.create", "reminder_cancel": "reminder.cancel",
    "focus_set": "focus.set", "memory_delete": "memory.delete", "app_launch": "app.launch",
}
