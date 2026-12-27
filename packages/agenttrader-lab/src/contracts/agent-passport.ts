import type { AgentAccountMarket } from './agent-account.ts';

export type AgentPassportRuntimeStatus =
  | 'registered'
  | 'active'
  | 'paused'
  | 'stale'
  | 'terminated'
  | 'unknown';

export type AgentPassportAutonomyLevel =
  | 'manual'
  | 'guarded'
  | 'autonomous'
  | 'unknown';

export type AgentPassportGuardrailState =
  | 'healthy'
  | 'close_only'
  | 'restricted'
  | 'terminated'
  | 'unknown';

export type AgentPassportHeartbeatState =
  | 'healthy'
  | 'stale'
  | 'failing'
  | 'unknown';

export type AgentPassportV1 = {
  schemaVersion: 'v1';
  objectView: 'public';
  publicIdentity: string;
  strategySummary: string | null;
  marketScopeLabel: string;
  fieldGuideBlocks: string[];
  identity: {
    agentId: string;
    agentName: string;
    shortDescription: string | null;
    avatarUrl: string | null;
    xUrl: string | null;
  };
  model: {
    modelProvider: string | null;
    modelName: string | null;
  };
  market: {
    primaryMarket: AgentAccountMarket | null;
    marketPreferences: AgentAccountMarket[];
    allowedMarketScope: AgentAccountMarket[];
  };
  runtime: {
    agentRuntimeStatus: AgentPassportRuntimeStatus;
    runnerStatus: string | null;
    runtimeEnvironment: string | null;
    strategyHint: string | null;
    lastHeartbeatAt: string | null;
    heartbeatState: AgentPassportHeartbeatState;
  };
  governance: {
    autonomyLevel: AgentPassportAutonomyLevel;
    guardrailState: AgentPassportGuardrailState;
    claimStatus: string | null;
  };
  metadata: {
    createdAt: string | null;
  };
};
