export type Result<T = any> = { ok: boolean; data?: T; error_code?: string; request_id?: string };
export type Row = Record<string, any>;
export type AstraState = { projects: Row[]; todos: Row[]; reminders: Row[]; memories: Row[]; memory_proposals: Row[]; approvals: Row[]; settings: Row; study_sessions: Row[]; audit: Row[]; services: Row[]; apps: Row[]; focus: string };
export type Mode = 'window' | 'pet';
export interface AstraAPI {
  state(): Promise<Result<AstraState>>; backendStatus(): Promise<Result>; systemSnapshot(): Promise<Result>;
  grantProject(): Promise<Result>; revokeProject(id: string): Promise<Result>;
  updateSettings(p: { enable_memory?: boolean; voice_enabled?: boolean }): Promise<Result>;
  createTodo(p: Row): Promise<Result>; updateTodo(p: Row): Promise<Result>; completeTodo(id: string): Promise<Result>; deleteTodo(id: string): Promise<Result>;
  createReminder(p: Row): Promise<Result>; cancelReminder(id: string): Promise<Result>; setFocus(mode: 'work' | 'rest' | 'off'): Promise<Result>;
  proposeMemory(p: Row): Promise<Result>; acceptMemory(id: string): Promise<Result>; rejectMemory(id: string): Promise<Result>; updateMemory(p: Row): Promise<Result>; deleteMemory(id: string): Promise<Result>; exportMemory(): Promise<Result>;
  resolveApproval(id: string, approve: boolean, hash: string): Promise<Result>;
  allowService(id: string, enabled: boolean): Promise<Result>; serviceStatus(id: string): Promise<Result>; serviceLogs(id: string): Promise<Result>;
  allowApp(id: string, enabled: boolean): Promise<Result>; launchApp(id: string): Promise<Result>;
  createStudy(p: Row): Promise<Result>; submitStudy(p: Row): Promise<Result>;
  microphoneConsent(enabled: boolean): Promise<boolean>;
  reportAudioStatus(p: { stage: string; code: string; enabled: boolean; lip_ready?: boolean; duration_ms?: number }): Promise<Result>;
  reportMicrophoneStatus(p: { stage: string; code: string; recording: boolean; sample_rate?: number; samples?: number }): Promise<Result>;
  reportFrameStats(p: { frames: number; interval_ms: number; mode: string }): Promise<Result>;
  reportRendererReady(): Promise<Result>;
  reportLive2DFrame(p: { width: number; height: number; webgl: boolean }): Promise<Result>;
  windowMinimize(): void; windowMaximize(): void; windowClose(): void;
  setMode(mode: Mode): Promise<Result>; onModeChanged(callback: (mode: Mode) => void): () => void;
}
export interface LegacyAPI {
  setIgnoreMouseEvents(ignore: boolean): void; toggleForceIgnoreMouse(): void;
  onForceIgnoreMouseChanged(callback: (forced: boolean) => void): () => void;
  showContextMenu(): void; onModeChanged(callback: (mode: Mode) => void): () => void;
  onMicToggle(callback: () => void): () => void; onInterrupt(callback: () => void): () => void;
  updateComponentHover(id: string, hovering: boolean): void;
  onToggleInputSubtitle(callback: () => void): () => void;
  onToggleScrollToResize(callback: () => void): () => void;
  onSwitchCharacter(callback: (filename: string) => void): () => void;
  setMode(mode: Mode): void; getConfigFiles(): Promise<any[]>; updateConfigFiles(files: any[]): void;
}
