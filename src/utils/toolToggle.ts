import type { TFunction } from "i18next";
import { Modal } from "antd";

export type ToolToggleId = "clipboard" | "screenshot";

export type ToolToggleCopy = {
  enableTitle: string;
  enableBody: string;
  disableTitle: string;
  disableBody: string;
  enableOk: string;
  disableOk: string;
  cancel: string;
};

type Translate = TFunction;

const copy: Record<ToolToggleId, ToolToggleCopy> = {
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
};

export function confirmToolChange(t: Translate, tool: ToolToggleId | ToolToggleCopy, enabled: boolean, onOk: () => void | Promise<void>) {
  const item = typeof tool === "string" ? copy[tool] : tool;
  Modal.confirm({
    title: t(enabled ? item.enableTitle : item.disableTitle),
    content: t(enabled ? item.enableBody : item.disableBody),
    okText: t(enabled ? item.enableOk : item.disableOk),
    cancelText: t(item.cancel),
    okButtonProps: enabled ? undefined : { danger: true },
    onOk,
  });
}
