import { describe, it, expect, beforeEach, vi } from "vitest";
import { PACKAGE_VERSION } from "../../version.js";

// Hoisted so it exists before the mock factory runs (the factory fires as soon
// as anything imports "@translated/lara", which happens transitively before
// module-scope consts would be initialized).
const { instances } = vi.hoisted(() => ({ instances: [] as any[] }));

vi.mock("@translated/lara", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@translated/lara")>();
  return {
    ...actual,
    Translator: vi.fn(function () {
      const instance = { client: { setExtraHeader: vi.fn() } };
      instances.push(instance);
      return instance;
    }),
  };
});

// The MCP SDK Server is replaced by a handler registry, so the test can invoke the very handlers
// getMcpServer registered.
const { handlers } = vi.hoisted(() => ({ handlers: new Map<string, any>() }));

vi.mock("@modelcontextprotocol/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@modelcontextprotocol/server")>()),
  Server: vi.fn(function () { return {
    setRequestHandler: (method: string, handler: any) => handlers.set(method, handler),
    getClientVersion: () => undefined,
  }; }),
}));

vi.mock("../../mcp/tools.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../mcp/tools.js")>()),
  CallTool: vi.fn(async () => ({ content: [] })),
}));
vi.mock("../../mcp/resources.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../mcp/resources.js")>()),
  ReadResource: vi.fn(async () => ({ contents: [] })),
}));

const { default: getMcpServer } = await import("../../mcp/server.js");

describe("getMcpServer Lara client headers", () => {
  beforeEach(() => {
    instances.length = 0;
  });

  it("sets X-Lara-Client and X-Lara-Client-Version on every SDK call", () => {
    getMcpServer("test-id", "test-secret");

    expect(instances).toHaveLength(1);
    const setExtraHeader = instances[0].client.setExtraHeader;

    expect(setExtraHeader).toHaveBeenCalledWith("X-Lara-Client", "MCP");
    expect(setExtraHeader).toHaveBeenCalledWith(
      "X-Lara-Client-Version",
      PACKAGE_VERSION
    );
    expect(setExtraHeader).toHaveBeenCalledTimes(2);
  });

  it("names the calling assistant in X-Lara-Client on each request", async () => {
    getMcpServer("test-id", "test-secret");
    const setExtraHeader = instances[0].client.setExtraHeader;
    const clientHeader = () => setExtraHeader.mock.calls.filter(([name]: string[]) => name === "X-Lara-Client").at(-1)?.[1];
    const call = (params: Record<string, unknown>, ctx?: unknown) =>
      handlers.get("tools/call")({ method: "tools/call", params: { name: "translate", arguments: {}, ...params } }, ctx);

    await call({ _meta: { "openai/userAgent": "x" } });
    expect(clientHeader()).toBe("MCP-chatgpt");

    await call({}, { mcpReq: { envelope: { "io.modelcontextprotocol/clientInfo": { name: "claude-ai" } } } });
    expect(clientHeader()).toBe("MCP-claude");

    await call({}, { http: { req: new Request("http://mcp/v1", { headers: { "user-agent": "Cursor/1.7.2" } }) } });
    expect(clientHeader()).toBe("MCP-cursor");

    await handlers.get("resources/read")({ method: "resources/read", params: { uri: "lara://memories" } });
    expect(clientHeader()).toBe("MCP");
  });
});
