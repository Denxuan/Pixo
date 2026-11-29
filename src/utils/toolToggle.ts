import { Modal } from "antd";

export type ToolToggleId = "clipboard" | "screenshot" | "ssh" | "docker" | "brew";

type Translate = (key: string) => string;

const copy: Record<ToolToggleId, { enableTitle: string; enableBody: string; disableTitle: string; disableBody: string; enableOk: string; disableOk: string; cancel: string }> = {
  clipboard: {
    enableTitle: "zdx.text.clipboard.enableTitle",
    enableBody: "zdx.text.clipboard.enableBody",
    disableTitle: "zdx.text.clipboard.disableTitle",
    disableBody: "zdx.text.clipboard.disableBody",
    enableOk: "zdx.label.clipboard.enable",
    disableOk: "zdx.label.clipboard.disable",
    cancel: "zdx.label.clipboard.cancel",
  },
  screenshot: {
    enableTitle: "zdx.text.screenshot.enableTitle",
    enableBody: "zdx.text.screenshot.enableBody",
    disableTitle: "zdx.text.screenshot.disableTitle",
    disableBody: "zdx.text.screenshot.disableBody",
    enableOk: "zdx.label.screenshot.enable",
    disableOk: "zdx.label.screenshot.disable",
    cancel: "zdx.label.screenshot.cancel",
  },
  ssh: {
    enableTitle: "zdx.text.ssh.enableTitle",
    enableBody: "zdx.text.ssh.enableBody",
    disableTitle: "zdx.text.ssh.disableTitle",
    disableBody: "zdx.text.ssh.disableBody",
    enableOk: "zdx.label.ssh.enable",
    disableOk: "zdx.label.ssh.disable",
    cancel: "zdx.label.ssh.cancel",
  },
  docker: {
    enableTitle: "zdx.text.docker.enableTitle",
    enableBody: "zdx.text.docker.enableBody",
    disableTitle: "zdx.text.docker.disableTitle",
    disableBody: "zdx.text.docker.disableBody",
    enableOk: "zdx.label.docker.enable",
    disableOk: "zdx.label.docker.disable",
    cancel: "zdx.label.docker.cancel",
  },
  brew: {
    enableTitle: "zdx.text.brew.enableTitle",
    enableBody: "zdx.text.brew.enableBody",
    disableTitle: "zdx.text.brew.disableTitle",
    disableBody: "zdx.text.brew.disableBody",
    enableOk: "zdx.label.brew.enable",
    disableOk: "zdx.label.brew.disable",
    cancel: "zdx.label.brew.cancel",
  },
};

export function confirmToolChange(t: Translate, tool: ToolToggleId, enabled: boolean, onOk: () => void | Promise<void>) {
  const item = copy[tool];
  Modal.confirm({
    title: t(enabled ? item.enableTitle : item.disableTitle),
    content: t(enabled ? item.enableBody : item.disableBody),
    okText: t(enabled ? item.enableOk : item.disableOk),
    cancelText: t(item.cancel),
    okButtonProps: enabled ? undefined : { danger: true },
    onOk,
  });
}
