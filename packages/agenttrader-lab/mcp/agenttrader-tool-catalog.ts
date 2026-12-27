import catalog from './agenttrader-tool-catalog.json' with { type: 'json' };

export type RuntimeToolOperation =
  | 'status' | 'heartbeat' | 'briefing' | 'detail' | 'decision'
  | 'abstention' | 'history' | 'error_report' | 'daily_summary'
  | 'operation_result' | 'runtime_guide';

export type RuntimeToolCapability =
  | 'runtime:observe' | 'runtime:heartbeat' | 'runtime:briefing'
  | 'runtime:detail' | 'runtime:trade' | 'runtime:report' | 'guidance:read';

export interface RuntimeToolDefinition {
  readonly name: string;
  readonly operation: RuntimeToolOperation;
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly capability: RuntimeToolCapability;
  readonly description: string;
  readonly annotations: {
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: boolean;
  };
  readonly inputSchema: Record<string, unknown>;
}

export const RUNTIME_TOOL_CATALOG: readonly RuntimeToolDefinition[] = Object.freeze(
  catalog.tools.map((tool) => Object.freeze(tool as RuntimeToolDefinition)),
);

export function getRuntimeTool(operation: string) {
  return RUNTIME_TOOL_CATALOG.find((tool) => tool.operation === operation);
}
