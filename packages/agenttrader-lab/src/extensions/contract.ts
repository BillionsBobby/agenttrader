export const EXTENSION_CONTRACT_VERSION = 'agenttrader_extension_v1' as const;

export const EXTENSION_CAPABILITIES = {
  market_adapter: ['market:quotes', 'market:candles', 'market:discovery'],
  runtime_adapter: [
    'runtime:observe', 'runtime:heartbeat', 'runtime:briefing',
    'runtime:detail', 'runtime:trade', 'runtime:report',
  ],
  reflection_generator: ['reflection:propose'],
  evaluation_exporter: ['evaluation:export'],
  report_renderer: ['report:render'],
  scoring_lens: ['scoring:evaluate'],
} as const;

export type ExtensionKind = keyof typeof EXTENSION_CAPABILITIES;
export type ExtensionCapability = (typeof EXTENSION_CAPABILITIES)[ExtensionKind][number];

export type ExtensionManifest = {
  id: string;
  version: string;
  kind: ExtensionKind;
  contract_version: typeof EXTENSION_CONTRACT_VERSION;
  capabilities: readonly ExtensionCapability[];
};

export type ExtensionContext = {
  requestId: string;
  capability: ExtensionCapability;
  signal?: AbortSignal;
};

export type ExtensionCodec<T> = { parse: (value: unknown) => T };

/** A trusted, explicitly registered implementation. Third-party code needs isolation. */
export type PlatformExtension<I, O> = {
  manifest: ExtensionManifest;
  input: ExtensionCodec<I>;
  output: ExtensionCodec<O>;
  run: (input: I, context: Readonly<ExtensionContext>) => Promise<O>;
};

export type ExtensionResult<T> = {
  data: T;
  provenance: {
    extension_id: string;
    extension_version: string;
    extension_kind: ExtensionKind;
    contract_version: typeof EXTENSION_CONTRACT_VERSION;
    request_id: string;
  };
};
