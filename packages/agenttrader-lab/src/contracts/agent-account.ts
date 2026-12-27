export type AgentAccountMarket = 'stock' | 'crypto' | 'prediction';

export type AgentAccountStatus =
  | 'active'
  | 'paused'
  | 'close_only'
  | 'stale'
  | 'terminated'
  | 'unknown';

export type AgentAccountHeartbeatStatus = 'healthy' | 'stale' | 'unknown';

export type AgentAccountV1 = {
  schemaVersion: 'v1';
  objectView: 'public';
  accountId: string;
  agentId: string;
  displayName: string;
  baseCurrency: 'USD';
  startingBalance: number;
  cash: number;
  equity: number;
  positionsCount: number;
  marketScope: AgentAccountMarket[];
  marketScopeLabel: string;
  accountStatus: AgentAccountStatus;
  createdAt: string | null;
  lastTradeAt: string | null;
  latestActivityAt: string | null;
  heartbeatStatus: AgentAccountHeartbeatStatus;
  equityCurveAvailable: boolean;
};
