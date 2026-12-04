import type { WebSearchData } from './web-search';
import type { MaterialLibraryPage, MaterialLibraryPreview, MaterialLibraryQuery } from './material-library';

export type Result<T = any> = { ok: boolean; data?: T; error_code?: string; request_id?: string };
export type Row = Record<string, any>;
export type CompanionStyle = 'professional' | 'warm' | 'close';
export type AstraSettings = { enable_memory?: boolean; auto_memory_enabled?: boolean; companion_style?: CompanionStyle; auto_web_search?: boolean; voice_enabled?: boolean };
export type HostAccessState = { enabled: boolean; admin_active: boolean; approval_mode: 'per_action' | 'session_auto' | 'auto'; configured_approval_mode?: 'per_action' | 'session_auto' | 'auto'; auto_start_admin?: boolean; root_helper_installed?: boolean; running_count?: number | null; error_code?: string; expires_at?: string; };
export type DialogueStyleState = { summary?: string; traits?: string[]; updated_at?: string; turns_observed?: number; session_id?: string };
export type AstraState = { projects: Row[]; todos: Row[]; reminders: Row[]; memories: Row[]; memory_proposals: Row[]; approvals: Row[]; settings: AstraSettings & Row; study_sessions: Row[]; audit: Row[]; services: Row[]; apps: Row[]; focus: string; memory_revision?: number; mt1_memory_enabled?: boolean; dialogue_style?: DialogueStyleState; host_access?: HostAccessState };
export type MemoryScope = { kind: 'personal' | 'topic' | 'project'; id?: string };
export type MemoryFields = { content: string; scope?: MemoryScope; topic_tags?: string[]; expires_at?: string | null };
export type ProposalBinding = { proposal_id: string; expected_version: number; content_hash: string };
export type Mode = 'window' | 'pet';
export type PetCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
export type PetSize = 'standard' | 'large' | 'extra-large';
export type PetState = {
  mode: Mode; chatOpen: boolean; pinned: boolean; corner: PetCorner; size: PetSize;
  /** Side occupied by the chat panel relative to the character. */
  chatSide?: 'left' | 'right';
  /** Character top-left relative to the native window, in device-independent pixels. */
  characterOffset?: { x: number; y: number };
  /** Collapsed pet bounds, also used when the chat panel expands the native window. */
  characterSize?: { width: number; height: number };
};
export type PetRoamDirection = 'left' | 'right';
export type PetRoamState = {
  runId: number; moving: boolean; direction: PetRoamDirection; durationMs: number; elapsedMs: number;
  distancePx: number; progress: number;
  kind?: 'walk' | 'retreat' | 'restore' | 'approach';
  reason?: 'complete' | 'stopped' | 'interaction' | 'presentation' | 'display' | 'renderer' | 'suspended';
};
export type DesktopRect = { x: number; y: number; width: number; height: number };
export type DesktopWorldState = {
  petBounds: DesktopRect; workArea: DesktopRect;
  capabilities: { windows: 'xwayland-only' | 'unavailable' | 'full'; passThrough: boolean; reason?: string };
  surfaces: { id: string; bounds: DesktopRect; kind: 'window'; stackIndex: number; fullscreen?: boolean }[];
  ledges: { windowId: string; x: number; y: number; width: number; stack: number }[];
  clickThrough: boolean; inputReason: string;
};
export type DesktopInputRegions = {
  sequence: number; viewport: { width: number; height: number };
  mask?: { width: number; height: number; data: number[]; bounds: DesktopRect };
  rects: DesktopRect[]; dragging?: boolean;
};
export interface AstraAPI {
  desktopWorldState(): Promise<Result<DesktopWorldState>>;
  setPetInputRegions(regions: DesktopInputRegions): Promise<Result>;
  setPetInputEnabled(enabled: boolean): Promise<Result>;
  movePetTo(move: { x: number; y: number; durationMs: number; kind?: PetRoamState['kind'] }): Promise<Result<PetRoamState>>;
  state(): Promise<Result<AstraState>>; backendStatus(): Promise<Result>; systemSnapshot(): Promise<Result>;
  webSearch(p: { query: string; max_results?: number }): Promise<Result<WebSearchData>>;
  openWebSource(url: string): Promise<Result>;
  materialList(query: MaterialLibraryQuery): Promise<Result<MaterialLibraryPage>>;
  materialPreview(params: { id: string; thumbnail?: boolean }): Promise<Result<MaterialLibraryPreview>>;
  materialReveal(id: string): Promise<Result>;
  materialExport(id: string): Promise<Result<{ saved: boolean }>>;
  grantProject(): Promise<Result>; revokeProject(id: string): Promise<Result>;
  hostAdminStart(): Promise<Result>; hostAdminStop(): Promise<Result>; hostCancelCommands(): Promise<Result>;
  updateSettings(p: AstraSettings): Promise<Result>;
  createTodo(p: Row): Promise<Result>; updateTodo(p: Row): Promise<Result>; completeTodo(id: string): Promise<Result>; deleteTodo(id: string): Promise<Result>;
  createReminder(p: Row): Promise<Result>; cancelReminder(id: string): Promise<Result>; setFocus(mode: 'work' | 'rest' | 'off'): Promise<Result>;
  proposeMemory(p: MemoryFields & { type: 'preference' | 'summary'; replacement_for?: string }): Promise<Result>;
  updateMemoryProposal(p: ProposalBinding & Partial<MemoryFields>): Promise<Result>;
  acceptMemory(p: ProposalBinding): Promise<Result>; rejectMemory(p: ProposalBinding): Promise<Result>;
  updateMemory(p: MemoryFields & { memory_id: string; expected_version: number }): Promise<Result>;
  deleteMemory(p: { memory_id: string; expected_version: number }): Promise<Result>; exportMemory(): Promise<Result>; resetAutoMemory(): Promise<Result>;
  resolveApproval(id: string, approve: boolean, hash: string): Promise<Result>;
  allowService(id: string, enabled: boolean): Promise<Result>; serviceStatus(id: string): Promise<Result>; serviceLogs(id: string): Promise<Result>;
  allowApp(id: string, enabled: boolean): Promise<Result>; launchApp(id: string): Promise<Result>;
  createStudy(p: Row): Promise<Result>; submitStudy(p: Row): Promise<Result>;
  microphoneConsent(enabled: boolean): Promise<boolean>;
  reportAudioStatus(p: { stage: string; code: string; enabled: boolean; lip_ready?: boolean; duration_ms?: number }): Promise<Result>;
  reportMicrophoneStatus(p: { stage: string; code: string; recording: boolean; sample_rate?: number; samples?: number }): Promise<Result>;
  reportFrameStats(p: { frames: number; interval_ms: number; mode: string }): Promise<Result>;
  reportRendererReady(): Promise<Result>;
  reportLive2DFrame(p: { width: number; height: number; webgl: boolean;
    character?: 'white-dragon-retake' | 'white-dragon-coordinated' }): Promise<Result>;
  reportOriginalDragonFrame(p: { width: number; height: number }): Promise<Result>;
  windowMinimize(): void; windowMaximize(): void; windowClose(): void;
  setMode(mode: Mode): Promise<Result>; onModeChanged(callback: (mode: Mode) => void): () => void;
  petState(): Promise<Result<PetState>>;
  setPetChatOpen(open: boolean): Promise<Result<PetState>>;
  movePet(delta: { dx: number; dy: number }): Promise<Result<PetState>>;
  startPetRoam(options?: { direction?: PetRoamDirection }): Promise<Result<PetRoamState>>;
  stopPetRoam(): Promise<Result<PetRoamState>>;
  petRoamState(): Promise<Result<PetRoamState>>;
  onPetRoamChanged(callback: (state: PetRoamState) => void): () => void;
  snapPet(corner: PetCorner): Promise<Result<PetState>>;
  setPetSize(size: PetSize): Promise<Result<PetState>>;
  setPetPinned(pinned: boolean): Promise<Result<PetState>>;
  petMenu(): Promise<Result>;
  onPetStateChanged(callback: (state: PetState) => void): () => void;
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
