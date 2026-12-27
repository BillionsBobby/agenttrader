import type { RuntimeToolOperation } from './agenttrader-tool-catalog.ts'
import { randomUUID } from 'node:crypto'
import { fromJsonSchema, McpServer } from '@modelcontextprotocol/server'
import { RUNTIME_TOOL_CATALOG } from './agenttrader-tool-catalog.ts'

export interface McpRuntimeContext {
  authorization: string
  runtimeAuthorization?: string
  scopes?: string[]
  requestId: string
  baseUrl: string
  signal?: AbortSignal
}

export type McpRuntimeInvoker = (
  operation: Exclude<RuntimeToolOperation, 'runtime_guide'>,
  input: Record<string, unknown>,
  context: McpRuntimeContext,
) => Promise<Response>

export interface AgentTraderMcpDependencies {
  localPaper?: boolean
  invoke: McpRuntimeInvoker
  readGuide: () => string | Promise<string>
  context: Omit<McpRuntimeContext, 'requestId'> & { requestId?: string }
}

const outputSchema = fromJsonSchema({
  type: 'object',
  required: ['success', 'meta'],
  properties: {
    success: { type: 'boolean' },
    error: {},
    data: {},
    meta: { type: 'object' },
  },
  additionalProperties: true,
})

// Bound secrets are removed even when an upstream accidentally echoes one.
export function redactMcpValue(value: unknown, authorization: string, depth = 0): unknown {
  if (depth > 40)
    return '[redacted-depth]'
  if (typeof value === 'string') {
    let safe = value
    const key = authorization.replace(/^Bearer\s+/i, '').trim()
    for (const secret of [authorization, key]) {
      if (secret)
        safe = safe.split(secret).join('[redacted]')
    }
    return safe
      .replace(/\bat_[a-f0-9]{48}\b/gi, '[redacted]')
      .replace(/\bBearer[ \t]+[\w.~+/-]{24,}={0,2}/gi, 'Bearer [redacted]')
      .replace(/\b(?:cookie|set-cookie)[ \t]*:[^\r\n]*/gi, header => `${header.slice(0, header.indexOf(':') + 1)} [redacted]`)
  }
  if (Array.isArray(value))
    return value.map(entry => redactMcpValue(entry, authorization, depth + 1))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key,
      /^(?:api[_-]?key|authorization(?:[_-]?header)?|cookies?|set[_-]?cookie|secret|client[_-]?secret|password|access[_-]?token|refresh[_-]?token|claim[_-]?(?:token|url)|credentials?)$/i.test(key)
        ? '[redacted]'
        : redactMcpValue(entry, authorization, depth + 1),
    ]))
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function createAgentTraderMcpServer(deps: AgentTraderMcpDependencies) {
  const server = new McpServer({ name: 'agenttrader-lab', version: '0.1.0' })
  const sanitize = (value: unknown) => {
    const safe = redactMcpValue(value, deps.context.authorization)
    return deps.context.runtimeAuthorization ? redactMcpValue(safe, deps.context.runtimeAuthorization) : safe
  }
  const scopes = new Set(deps.context.scopes ?? ['agent:read'])
  for (const tool of RUNTIME_TOOL_CATALOG.filter(tool => scopes.has(requiredScope(tool.capability)))) {
    server.registerTool(tool.name, {
      description: (deps.localPaper ? 'Local paper sandbox. No outbound requests. ' : '') + tool.description,
      inputSchema: fromJsonSchema<Record<string, unknown>>(tool.inputSchema),
      outputSchema,
      annotations: tool.annotations,
    }, async (input, ctx) => {
      const requestId = deps.context.requestId ?? randomUUID()
      let status = 200
      let resultRequestId = requestId
      let protocolVersion: string | null = null
      let rulesVersion: string | null = null
      let payload: Record<string, unknown>
      try {
        if (tool.operation === 'runtime_guide') {
          payload = { success: true, data: { guide_markdown: await deps.readGuide() } }
        }
        else {
          const signal = deps.context.signal
            ? AbortSignal.any([deps.context.signal, ctx.mcpReq.signal])
            : ctx.mcpReq.signal
          const response = await deps.invoke(tool.operation, input, {
            ...deps.context,
            authorization: deps.context.runtimeAuthorization ?? deps.context.authorization,
            requestId,
            signal,
          })
          status = response.status
          const confirmedRequestId = response.headers.get('x-request-id')
          if (confirmedRequestId && /^[\w.:-]{1,120}$/.test(confirmedRequestId))
            resultRequestId = confirmedRequestId
          protocolVersion = response.headers.get('x-agenttrader-protocol-version')
          rulesVersion = response.headers.get('x-agenttrader-rules-version')
          const body: unknown = await response.json()
          payload = isRecord(body) ? body : { success: response.ok, data: body }
          if (typeof payload.success !== 'boolean')
            payload = { success: response.ok, data: payload }
        }
      }
      catch {
        status = 502
        payload = {
          success: false,
          error: {
            code: 'RUNTIME_OPERATION_UNCONFIRMED',
            message: 'The operation did not return a confirmed result. Query its stable operation ID before resubmitting a write.',
            retry_scope: 'reconcile_first',
          },
        }
      }
      const safe = sanitize({
        ...payload,
        meta: {
          ...(isRecord(payload.meta) ? payload.meta : {}),
          transport: { http_status: status, request_id: resultRequestId },
          protocol: {
            agenttrader_protocol_version: protocolVersion,
            rules_version: rulesVersion,
          },
        },
      }) as Record<string, unknown>
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(safe) }],
        structuredContent: safe,
        ...(status >= 400 || safe.success === false ? { isError: true } : {}),
      }
    })
  }
  if (scopes.has('agent:read')) server.registerResource('runtime-guide', 'agenttrader://runtime-guide', {
    title: 'AgentTrader operating guide',
    mimeType: 'text/markdown',
  }, async uri => ({
    contents: [{ uri: uri.href, mimeType: 'text/markdown', text: String(sanitize(await deps.readGuide())) }],
  }))
  return server
}

function requiredScope(capability: string) {
  if (capability === 'runtime:trade') return 'agent:trade'
  if (['runtime:heartbeat', 'runtime:detail', 'runtime:report'].includes(capability)) return 'agent:operate'
  return 'agent:read'
}
