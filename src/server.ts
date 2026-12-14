import fs from "node:fs";

import { McpServer, type RegisteredTool, type ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AnySchema, ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { CallToolResult, ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";

import { FilesystemVaultBackend } from "./backend/filesystem.js";
import { LocalRestBackend } from "./backend/localRest.js";
import type { VaultBackend } from "./backend/types.js";
import { toolRegistrars } from "./tools/index.js";
import { toolAnnotations } from "./tools/annotations.js";
import { installScopedDiscovery } from "./tools/discovery.js";
import type { AppConfig } from "./types.js";

export type ApplicationContext = { backend: VaultBackend; close(): Promise<void> };
type ToolInputSchema = undefined | ZodRawShapeCompat | AnySchema;
type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;

export async function createApplication(config: AppConfig): Promise<ApplicationContext> {
  const backend: VaultBackend = config.backend === "local-rest" ? new LocalRestBackend(config) : new FilesystemVaultBackend(config);
  await backend.initialize();
  return { backend, close: () => backend.close() };
}

type McpServerOptions = { colorfulLogs?: boolean; requestScoped?: boolean; scopedDiscovery?: boolean };

export function createMcpServer(backend: VaultBackend, options: McpServerOptions = {}) {
  const { name, version } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { name: string; version: string };
  const server = new McpServer({ name, version });
  const catalog = options.scopedDiscovery && backend.requestScoped ? new Map<string, RegisteredTool>() : undefined;
  installToolRegistration(server, { ...options, requestScoped: backend.requestScoped === true }, backend, catalog);
  for (const registerTool of toolRegistrars) registerTool(server, backend);
  if (catalog) installScopedDiscovery(server, backend, catalog);
  return server;
}

export async function createServer(config: AppConfig, options: { application?: ApplicationContext } = {}) {
  const application = options.application ?? await createApplication(config);
  return { server: createMcpServer(application.backend, { colorfulLogs: config.colorfulLogs }), backend: application.backend, application };
}

function installToolRegistration(server: McpServer, options: McpServerOptions, backend: VaultBackend, catalog?: Map<string, RegisteredTool>): void {
  const registerTool = server.registerTool.bind(server);
  server.registerTool = ((name, config, callback) => {
    const tool = registerTool(
      name,
      { ...config, annotations: { ...config.annotations, ...toolAnnotations(name) } },
      wrapToolCallback(name, callback, options, backend),
    );
    catalog?.set(name, tool);
    return tool;
  }) as McpServer["registerTool"];
}

function wrapToolCallback<InputArgs extends ToolInputSchema>(toolName: string, callback: ToolCallback<InputArgs>, options: McpServerOptions, backend: VaultBackend): ToolCallback<InputArgs> {
  const wrapped = async (...args: Parameters<ToolCallback<InputArgs>>): Promise<CallToolResult> => {
    const startedAt = Date.now();
    const { input, extra: callerExtra } = extractToolCallArgs(args);
    const extra = options.requestScoped ? undefined : callerExtra;
    const inputBytes = jsonByteLength(input);
    try {
      const invoke = callback as (...invokeArgs: Parameters<ToolCallback<InputArgs>>) => CallToolResult | Promise<CallToolResult>;
      const result = await (backend.runWithTool ? backend.runWithTool(toolName, () => Promise.resolve(invoke(...args))) : invoke(...args));
      const error = result.isError === true && !options.requestScoped ? errorSummaryFromResult(result) : undefined;
      writeToolLog({ toolName, extra, requestScoped: options.requestScoped === true, inputBytes, outputBytes: jsonByteLength(result), durationMs: Date.now() - startedAt, status: result.isError === true ? "error" : "ok", colorful: options.colorfulLogs === true, ...(error ? { error } : {}) });
      return result;
    } catch (error) {
      writeToolLog({ toolName, extra, requestScoped: options.requestScoped === true, inputBytes, outputBytes: 0, durationMs: Date.now() - startedAt, status: "error", colorful: options.colorfulLogs === true, error: options.requestScoped ? "Authorized tool failed" : error instanceof Error ? error.message : String(error) });
      if (options.requestScoped) return { isError: true, content: [{ type: "text", text: "ACCESS_DENIED: Request authorization denied." }] };
      throw error;
    }
  };
  return wrapped as ToolCallback<InputArgs>;
}

function extractToolCallArgs(args: readonly unknown[]): { input: unknown; extra: Partial<ToolExtra> | undefined } {
  const maybeExtra = args.length > 1 ? args[1] : args[0];
  return {
    input: args.length > 1 ? args[0] : undefined,
    extra: isRecord(maybeExtra) ? maybeExtra : undefined,
  };
}

function writeToolLog(event: { toolName: string; extra: Partial<ToolExtra> | undefined; requestScoped: boolean; inputBytes: number; outputBytes: number; durationMs: number; status: "ok" | "error"; colorful: boolean; error?: string }): void {
  const caller = event.requestScoped ? ["caller=scoped"] : callerFields(event.extra);
  const fields = [
    colorize("[obsidian-vault-mcp]", "cyan", event.colorful),
    `tool=${colorize(event.toolName, "magenta", event.colorful)}`,
    ...caller,
    `in=${event.inputBytes}B`,
    `out=${event.outputBytes}B`,
    colorize(event.status, event.status === "ok" ? "green" : "red", event.colorful),
    colorize(`${event.durationMs}ms`, "yellow", event.colorful),
  ];
  if (event.error) fields.push(`error=${formatField(event.error, 120)}`);
  process.stderr.write(`${fields.join(" ")}\n`);
}

function colorize(value: string, color: "cyan" | "green" | "magenta" | "red" | "yellow", enabled: boolean): string {
  if (!enabled) return value;
  const codes = { cyan: 36, green: 32, magenta: 35, red: 31, yellow: 33 } as const;
  return `\u001B[${String(codes[color])}m${value}\u001B[0m`;
}

function callerFields(extra: Partial<ToolExtra> | undefined): string[] {
  const requestInfo = extra?.requestInfo;
  const headers = requestInfo?.headers;
  const fields = [`caller=${requestInfo ? "http" : "stdio"}`];
  const host = headers ? headerValue(headers, "host") : undefined;
  const origin = headers ? headerValue(headers, "origin") : undefined;
  const userAgent = headers ? headerValue(headers, "user-agent") : undefined;
  const requestId = extra?.requestId;
  if (host) fields.push(`host=${formatField(host, 80)}`);
  if (origin) fields.push(`origin=${formatField(origin, 80)}`);
  if (userAgent) fields.push(`ua=${formatField(userAgent, 80)}`);
  if (extra?.sessionId) fields.push(`session=${formatField(extra.sessionId, 40)}`);
  if (requestId !== undefined) fields.push(`request=${formatField(String(requestId), 40)}`);
  return fields;
}

function headerValue(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const match = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  const value = match?.[1];
  if (Array.isArray(value)) return value.join(",");
  return value;
}

function errorSummaryFromResult(result: CallToolResult): string | undefined {
  const text = result.content.find((item) => item.type === "text")?.text;
  return text ? text.replace(/\s+/gu, " ").trim() : undefined;
}

function jsonByteLength(value: unknown): number {
  if (value === undefined) return 0;
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");
  } catch {
    return 0;
  }
}

function formatField(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/gu, "_");
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1)}...` : normalized;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object");
}
