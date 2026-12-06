import { dockerEndpoints } from "@plugins/docker/ui/api";
import type { DockerEndpoint } from "@plugins/docker/ui/types";

export function matchesCommand(query: string, keywords: string[]) {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  return keywords.some((word) => word.toLowerCase().startsWith(text));
}

export async function dockerSearchHits(query: string) {
  const endpoints = await dockerEndpoints();
  const needle = query.trim().toLowerCase();
  return endpoints
    .filter((endpoint) => {
      const haystack = `${endpoint.name} ${endpoint.host ?? ""} ${endpoint.socketPath ?? ""}`.toLowerCase();
      return !needle || haystack.includes(needle);
    })
    .sort((left, right) => right.lastUsedAt - left.lastUsedAt || right.id - left.id)
    .slice(0, 6)
    .map((endpoint) => endpointHit(endpoint));
}

function endpointHit(endpoint: DockerEndpoint) {
  return {
    key: `docker-${endpoint.id}`,
    mark: "docker",
    groupKey: "zdx.label.nav.docker",
    title: endpoint.name,
    detail: endpoint.kind,
    usedAt: endpoint.lastUsedAt,
    hostId: endpoint.id,
  };
}
