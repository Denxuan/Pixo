import { confirm } from "@/components/ui/confirm";

type Copy = {
  enableTitle: string;
  enableBody: string;
  disableTitle: string;
  disableBody: string;
  enableOk: string;
  disableOk: string;
  cancel: string;
};

export function confirmToolChange(t: (key: string) => string, tool: Copy, enabled: boolean, onOk: () => void | Promise<void>) {
  confirm({
    title: t(enabled ? tool.enableTitle : tool.disableTitle),
    content: t(enabled ? tool.enableBody : tool.disableBody),
    okText: t(enabled ? tool.enableOk : tool.disableOk),
    cancelText: t(tool.cancel),
    okButtonProps: enabled ? undefined : { danger: true },
    onOk,
  });
}
