export const settingsSections = [
  { id: '总览', label: '常规', description: '调整陪伴方式、窗口与本机运行偏好。', group: '偏好设置' },
  { id: '角色', label: '角色与语音', description: '选择角色的神态、动作与语音交互方式。', group: '偏好设置' },
  { id: '素材', label: '角色素材库', description: '浏览原画、姿态与源文件，查看来源和配准范围。', group: '偏好设置' },
  { id: '记忆', label: '记忆与偏好', description: '查看、确认和管理允许 Astra 记住的内容。', group: '偏好设置' },
  { id: '权限', label: '权限与访问', description: '管理本机访问范围与每一次操作确认。', group: '偏好设置' },
  { id: '待办', label: '待办与提醒', description: '安排要做的事，查看本机提醒。', group: '工作与活动' },
  { id: '搜索', label: '网页搜索', description: '输入公开搜索词，查看搜索结果和来源。', group: '工作与活动' },
  { id: '学习', label: '学习', description: '开始基础练习，回顾自己的答案与错题。', group: '工作与活动' },
  { id: '审批', label: '操作记录', description: '审核待执行请求，并查看真实操作回执。', group: '工作与活动' },
] as const;

export type SettingsSection = typeof settingsSections[number]['id'];
const aliases: Record<string, SettingsSection> = {
  general: '总览', character: '角色', materials: '素材', memory: '记忆', permissions: '权限',
  tasks: '待办', search: '搜索', study: '学习', activity: '审批',
};

/** UI destinations only. Unknown external event data cannot create a page. */
export function resolveSettingsSection(value: unknown): SettingsSection | undefined {
  if (typeof value !== 'string') return undefined;
  if (settingsSections.some(section => section.id === value)) return value as SettingsSection;
  return Object.prototype.hasOwnProperty.call(aliases, value) ? aliases[value] : undefined;
}

export function settingsSection(value: SettingsSection) {
  return settingsSections.find(section => section.id === value)!;
}
