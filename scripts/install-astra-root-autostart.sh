#!/usr/bin/env bash
set -euo pipefail

RULE_FILE="/etc/polkit-1/rules.d/49-astra-companion-admin.rules"
HELPER="/usr/local/libexec/astra-companion-admin"

if [[ "${1:-}" == "--uninstall" ]]; then
  if [[ "$EUID" -ne 0 ]]; then
    echo "请使用 sudo 运行：sudo bash $0 --uninstall" >&2
    exit 1
  fi
  rm -f "$RULE_FILE"
  echo "已移除免密启动规则：$RULE_FILE"
  exit 0
fi

if [[ "$EUID" -ne 0 ]]; then
  echo "请使用 sudo 运行：sudo bash $0" >&2
  exit 1
fi

TARGET_USER="${SUDO_USER:-s}"
if [[ ! -x "$HELPER" ]]; then
  echo "未找到管理员执行器：$HELPER" >&2
  exit 1
fi

cat >"$RULE_FILE" <<EOF
// Allow Astra Companion's bound root helper to start without interactive password prompt for ${TARGET_USER}.
polkit.addRule(function(action, subject) {
  if (action.id === "org.freedesktop.policykit.exec" &&
      subject.user === "${TARGET_USER}" &&
      action.lookup("program") === "${HELPER}") {
    return polkit.Result.YES;
  }
});
EOF
chmod 0644 "$RULE_FILE"
echo "已安装 Astra 启动自动免密 root 规则：$RULE_FILE (仅限用户 ${TARGET_USER} 启动 ${HELPER})"
echo "如需撤销可随时运行：sudo bash $0 --uninstall"
