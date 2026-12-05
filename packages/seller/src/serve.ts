/** Minimal node:http → fetch-handler bridge (avoids a @hono/node-server dependency). */
import http from "node:http";
import type { AddressInfo } from "node:net";

export type FetchHandler = (req: Request) => Response | Promise<Response>;

export async function serve(fetchHandler: FetchHandler, o: { port?: number; hostname?: string } = {}) {
  const hostname = o.hostname ?? "127.0.0.1";
  const server = http.createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const ch of req) chunks.push(ch as Buffer);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
        else if (v !== undefined) headers.set(k, v);
      }
      const method = req.method ?? "GET";
      const body = chunks.length && method !== "GET" && method !== "HEAD" ? Buffer.concat(chunks) : undefined;
      const response = await fetchHandler(new Request(`http://${req.headers.host ?? hostname}${req.url}`, { method, headers, body }));
      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      res.statusCode = 500;
      res.end(String(e));
    }
  });
  await new Promise<void>((r) => server.listen(o.port ?? 0, hostname, r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://${hostname}:${port}`,
    port,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
