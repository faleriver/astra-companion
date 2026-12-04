import { contextBridge, ipcRenderer } from 'electron';
import type { AstraAPI, LegacyAPI } from '../shared/astra';
const call = (channel: string, params?: unknown) => ipcRenderer.invoke(`astra:${channel}`, params);
const userCall = (channel: string, params: unknown) => navigator.userActivation?.isActive
  ? call(channel, params)
  : Promise.resolve({ ok: false, error_code: 'USER_ACTIVATION_REQUIRED' });
const subscribe = (channel: string, callback: (...args: any[]) => void) => {
  const listener = (_event: Electron.IpcRendererEvent, ...args: any[]) => callback(...args);
  ipcRenderer.on(`astra:${channel}`, listener);
  return () => ipcRenderer.removeListener(`astra:${channel}`, listener);
};
const astra: AstraAPI = {
  state: () => call('state'), backendStatus: () => call('backend-status'), systemSnapshot: () => call('system'),
  webSearch: (params) => userCall('web-search', params),
  openWebSource: (url) => userCall('open-web-source', url),
  materialList: (query) => call('material-list', query),
  materialPreview: (params) => call('material-preview', params),
  materialReveal: (id) => userCall('material-reveal', id),
  materialExport: (id) => userCall('material-export', id),
  grantProject: () => call('project-grant'), revokeProject: (root_id) => call('project-revoke', { root_id }), updateSettings: (p) => call('settings', p),
  hostAdminStart: () => call('host-admin-start'), hostAdminStop: () => call('host-admin-stop'), hostCancelCommands: () => call('host-cancel'),
  createTodo: (p) => call('todo-create', p), updateTodo: (p) => call('todo-update', p), completeTodo: (todo_id) => call('todo-complete', { todo_id }), deleteTodo: (todo_id) => call('todo-delete', { todo_id }),
  createReminder: (p) => call('reminder-create', p), cancelReminder: (reminder_id) => call('reminder-cancel', { reminder_id }), setFocus: (mode) => call('focus', { mode }),
  proposeMemory: (p) => call('memory-propose', p), updateMemoryProposal: (p) => call('memory-proposal-update', p), acceptMemory: (p) => call('memory-accept', p), rejectMemory: (p) => call('memory-reject', p), updateMemory: (p) => call('memory-update', p), deleteMemory: (p) => call('memory-delete', p), exportMemory: () => call('memory-export'), resetAutoMemory: () => call('memory-reset-auto'),
  resolveApproval: (id, approve, hash) => ipcRenderer.invoke('astra:approval-resolve', id, approve, hash),
  allowService: (service_id, enabled) => call('service-allow', { service_id, enabled }), serviceStatus: (service_id) => call('service-status', { service_id }), serviceLogs: (service_id) => call('service-logs', { service_id, lines: 50 }),
  allowApp: (app_id, enabled) => call('app-allow', { app_id, enabled }), launchApp: (app_id) => call('app-launch', { app_id }), createStudy: (p) => call('study-create', p), submitStudy: (p) => call('study-submit', p),
  reportAudioStatus: (p) => call('audio-status', p),
  reportMicrophoneStatus: (p) => call('microphone-status', p),
  reportFrameStats: (p) => call('frame-stats', p),
  reportRendererReady: () => call('renderer-ready'),
  reportLive2DFrame: (p) => call('live2d-frame', p),
  reportOriginalDragonFrame: (p) => call('original-dragon-frame', p),
  microphoneConsent: (enabled) => call('microphone', enabled), windowMinimize: () => ipcRenderer.send('astra:window-minimize'), windowMaximize: () => ipcRenderer.send('astra:window-maximize'), windowClose: () => ipcRenderer.send('astra:window-close'),
  setMode: (mode) => call('mode', mode), onModeChanged: (cb) => subscribe('mode-changed', cb),
  petState: () => call('pet-state'), setPetChatOpen: (open) => call('pet-chat', open),
  desktopWorldState: () => call('desktop-world'),
  setPetInputRegions: (regions) => call('pet-input-regions', regions),
  setPetInputEnabled: (enabled) => call('pet-input-enabled', enabled),
  movePetTo: (move) => call('pet-move-to', move),
  movePet: (delta) => call('pet-move', delta), snapPet: (corner) => call('pet-snap', corner),
  startPetRoam: (options) => call('pet-roam-start', options), stopPetRoam: () => call('pet-roam-stop'),
  petRoamState: () => call('pet-roam-state'), onPetRoamChanged: (cb) => subscribe('pet-roam-changed', cb),
  setPetSize: (size) => call('pet-size', size), setPetPinned: (pinned) => call('pet-pin', pinned), petMenu: () => call('pet-menu'),
  onPetStateChanged: (cb) => subscribe('pet-state-changed', cb),
};
const noop = () => {};
const api: LegacyAPI = {
  setIgnoreMouseEvents: noop, toggleForceIgnoreMouse: noop, onForceIgnoreMouseChanged: () => noop, showContextMenu: () => { void astra.petMenu(); },
  onModeChanged: astra.onModeChanged, onMicToggle: () => noop, onInterrupt: () => noop, updateComponentHover: noop,
  onToggleInputSubtitle: () => noop, onToggleScrollToResize: () => noop, onSwitchCharacter: () => noop,
  setMode: (mode) => { void astra.setMode(mode); }, getConfigFiles: async () => [], updateConfigFiles: noop,
};
contextBridge.exposeInMainWorld('astra', Object.freeze(astra));
contextBridge.exposeInMainWorld('api', Object.freeze(api));
contextBridge.exposeInMainWorld('electron', { process: { platform: process.platform } });
