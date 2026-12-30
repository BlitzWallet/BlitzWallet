const ALBY_PUBLISH_URL = 'https://api.getalby.com/nwc/publish';
// The caller holds the global NWC lock while it publishes its response, so a
// gateway that never answers must not block every later request.
const PUBLISH_TIMEOUT_MS = 8000;
const PUBLISH_ATTEMPTS = 2;

// Re-sending the same signed event is safe: relays deduplicate by event id.
async function publishEvent(event, relayUrl) {
  for (let attempt = 1; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PUBLISH_TIMEOUT_MS);
    try {
      const response = await fetch(ALBY_PUBLISH_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ relayUrl, event }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTPS ${response.status}`);
      return;
    } catch (error) {
      console.error(`NWC publish attempt ${attempt} failed:`, error?.message);
      if (attempt >= PUBLISH_ATTEMPTS) throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Publishes an array of messages to a single relay. Never throws for a failed
 * publish: callers must check `failed`.
 * @param {Array} events - Array of finalized Nostr events to publish
 * @param {string} relayUrl - Single relay URL to publish to
 * @returns {Object} Publishing results with success/failure counts
 */
export async function publishToSingleRelay(events, relayUrl) {
  if (!events || events.length === 0) {
    return { successful: 0, total: 0, failed: 0 };
  }

  if (!relayUrl) {
    throw new Error('Relay URL is required');
  }

  const results = await Promise.allSettled(
    events.map(event => publishEvent(event, relayUrl)),
  );
  const successful = results.filter(r => r.status === 'fulfilled').length;
  return {
    successful,
    total: events.length,
    failed: events.length - successful,
  };
}
