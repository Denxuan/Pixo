import type { TFunction } from "i18next";
import { Modal } from "antd";

const copy = {
  enableTitle: "zdx.text.devtools.enableTitle",
  enableBody: "zdx.text.devtools.enableBody",
  disableTitle: "zdx.text.devtools.disableTitle",
  disableBody: "zdx.text.devtools.disableBody",
  enableOk: "zdx.label.devtools.enable",
  disableOk: "zdx.label.devtools.disable",
  cancel: "zdx.label.devtools.cancel",
};

export function confirmToolChange(t: TFunction, enabled: boolean, onOk: () => void | Promise<void>) {
  Modal.confirm({
    title: t(enabled ? copy.enableTitle : copy.disableTitle),
    content: t(enabled ? copy.enableBody : copy.disableBody),
    okText: t(enabled ? copy.enableOk : copy.disableOk),
    cancelText: t(copy.cancel),
    okButtonProps: enabled ? undefined : { danger: true },
    onOk,
  });
}
