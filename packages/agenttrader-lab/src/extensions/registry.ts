import {
  EXTENSION_CAPABILITIES,
  EXTENSION_CONTRACT_VERSION,
  type ExtensionContext,
  type ExtensionManifest,
  type ExtensionResult,
  type PlatformExtension,
} from './contract.ts';

export function defineExtension<I, O>(extension: PlatformExtension<I, O>): PlatformExtension<I, O> {
  const { manifest } = extension;
  if (!/^[a-z][a-z0-9.-]{0,127}$/.test(manifest.id)
    || !/^\d+\.\d+\.\d+$/.test(manifest.version)
    || manifest.contract_version !== EXTENSION_CONTRACT_VERSION) {
    throw new Error('Invalid extension identity or contract version');
  }
  const allowed: readonly string[] = EXTENSION_CAPABILITIES[manifest.kind] ?? [];
  if (!manifest.capabilities.length
    || new Set(manifest.capabilities).size !== manifest.capabilities.length
    || manifest.capabilities.some(capability => !allowed.includes(capability))) {
    throw new Error('Extension capability is outside its kind');
  }
  const frozen: ExtensionManifest = Object.freeze({
    ...manifest,
    capabilities: Object.freeze([...manifest.capabilities]),
  });
  return Object.freeze({ ...extension, manifest: frozen });
}

export async function invokeExtension<I, O>(
  extension: PlatformExtension<I, O>,
  input: unknown,
  context: ExtensionContext,
): Promise<ExtensionResult<O>> {
  if (!extension.manifest.capabilities.includes(context.capability)) {
    throw new Error('Extension capability was not granted');
  }
  if (!context.requestId || context.requestId.length > 256) {
    throw new Error('A bounded request ID is required');
  }
  context.signal?.throwIfAborted();
  const parsed = extension.input.parse(input);
  const output = await extension.run(parsed, Object.freeze({ ...context }));
  // A late cancellation cannot erase a committed core receipt.
  return {
    data: extension.output.parse(output),
    provenance: {
      extension_id: extension.manifest.id,
      extension_version: extension.manifest.version,
      extension_kind: extension.manifest.kind,
      contract_version: extension.manifest.contract_version,
      request_id: context.requestId,
    },
  };
}
