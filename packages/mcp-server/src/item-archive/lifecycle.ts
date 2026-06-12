import type { FoundryClient } from '../foundry-client.js';
import type { Logger } from '../logger.js';
import { fetchDeleteArchiveSettings } from './delete-helpers.js';
import { itemArchiveStore } from './store.js';

export async function enforceArchiveRetentionOnConnect(
  foundryClient: FoundryClient,
  logger: Logger
): Promise<void> {
  if (!foundryClient.isConnected()) {
    return;
  }

  try {
    const worldData = await foundryClient.query('foundry-mcp-bridge.getWorldInfo');
    const worldId = worldData?.id;
    if (!worldId || typeof worldId !== 'string') {
      logger.debug('Skipping item archive retention; active world id unavailable');
      return;
    }

    const settings = await fetchDeleteArchiveSettings(foundryClient);
    const result = await itemArchiveStore.enforceRetention(worldId, settings);

    logger.info('Item archive retention enforced on Foundry connect', {
      worldId,
      purgedCount: result.purgedCount,
    });
  } catch (error) {
    logger.warn('Failed to enforce item archive retention on connect', {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}
