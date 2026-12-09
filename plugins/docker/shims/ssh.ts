import type { DockerHost } from "@plugins/docker/ui/types";

import { externals } from "./externals";

export type SshToolStatus = {
  enabled: boolean;
};

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return externals().invoke<T>("plugin_call", { id: "ssh", command, payload: args ?? {} });
}

export function sshStatus() {
  return call<SshToolStatus>("ssh.status");
}

export function sshHosts() {
  return call<DockerHost[]>("ssh.hosts");
}
