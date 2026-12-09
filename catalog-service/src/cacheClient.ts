import {
  ReplicationError
} from "./replication.js";

const FRONTEND_URL =
  process.env.FRONTEND_URL || "";

const INTERNAL_TOKEN =
  process.env.INTERNAL_TOKEN || "";

// Send a cache coordination request to the frontend.
async function cacheRequest(

  route: string,

  writeId: string

): Promise<void> {

  if (!FRONTEND_URL || !INTERNAL_TOKEN) {

    throw new ReplicationError(
      503,
      "Cache coordination is not configured"
    );
  }

  try {

    const response = await fetch(
      `${FRONTEND_URL}${route}`,
      {

        method: "POST",

        headers: {

          "Content-Type":
            "application/json",

          "X-Internal-Token":
            INTERNAL_TOKEN
        },

        body: JSON.stringify({
          writeId
        }),

        signal: AbortSignal.timeout(3000)
      }
    );

    if (!response.ok) {

      throw new ReplicationError(

        503,

        `Cache coordination failed: HTTP ${response.status}`
      );
    }

    await response.json();

  } catch (error) {

    if (error instanceof ReplicationError) {
      throw error;
    }

    throw new ReplicationError(
      503,
      "Frontend cache coordination unavailable"
    );
  }
}

// Invalidate before writing either catalog database.
export async function invalidateCache(

  bookId: number,

  writeId: string

): Promise<void> {

  const start = performance.now();

  await cacheRequest(
    `/internal/cache/invalidate/${bookId}`,
    writeId
  );

  const elapsed = performance.now() - start;

  console.log(
    `[Cache Coordination] Invalidated book ${bookId} in ${elapsed.toFixed(3)} ms`
  );
}

// Release the write marker after replication completes.
export async function completeCacheWrite(

  bookId: number,

  writeId: string

): Promise<void> {

  const start = performance.now();

  await cacheRequest(
    `/internal/cache/complete/${bookId}`,
    writeId
  );

  const elapsed = performance.now() - start;

  console.log(
    `[Cache Coordination] Completed book ${bookId} in ${elapsed.toFixed(3)} ms`
  );
}