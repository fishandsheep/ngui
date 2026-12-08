import type { ConfigModel } from "./model";
import type { RouteRequest } from "./types";

/** Requests the configuration is prepared to answer, offered as starting points. */
export function suggestRequests(model: ConfigModel): RouteRequest[] {
  const requests: RouteRequest[] = [];
  const seen = new Set<string>();

  // Servers that answer a real name first; catch-all-only servers come last.
  const named = (server: ConfigModel["httpServers"][number]) =>
    server.names.some((name) => name.kind === "exact" && !name.invalid) ? 0 : 1;
  const ordered = [...model.httpServers].sort((left, right) => named(left) - named(right));
  for (const server of ordered) {
    const listen = server.listens.find((item) => item.port) ?? server.listens[0];
    const port = listen?.port ?? (listen?.ssl ? 443 : 80);
    const scheme = listen?.ssl || port === 443 ? "https" : "http";
    const host = server.names.find((name) => name.kind === "exact" && !name.invalid)?.name ?? "";

    const locations = server.locations.filter((location) => !location.named && !location.kind.startsWith("regex"));
    const paths = locations.length > 0 ? locations.map((location) => location.pattern || "/") : ["/"];

    for (const path of paths.slice(0, 4)) {
      const request: RouteRequest = { scheme, host, port, path, query: "", method: "GET", headers: {} };
      const key = `${request.scheme}|${request.host}|${request.port}|${request.path}`;
      if (seen.has(key)) continue;
      seen.add(key);
      requests.push(request);
    }
  }

  return requests.slice(0, 8);
}
