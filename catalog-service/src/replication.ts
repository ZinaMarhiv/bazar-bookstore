import type { Book, CatalogUpdate } from "./catalog.js";

// Replica configuration is supplied through Docker Compose.
export const replicaId =
  process.env.REPLICA_ID || "catalog-1";

export const replicaRole =
  process.env.REPLICA_ROLE || "primary";

export const primaryUrl =
  process.env.PRIMARY_URL || "";

export const peerUrl =
  process.env.PEER_URL || "";

export const isPrimary = replicaRole === "primary";

export class ReplicationError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "ReplicationError";
  }
}

// Perform an internal REST request to another replica.
async function replicaRequest(
  baseUrl: string,
  route: string,
  method: "GET" | "PUT",
  body?: unknown
): Promise<Book> {

  if (!baseUrl) {
    throw new ReplicationError(
      503,
      "Replica URL is not configured"
    );
  }

  let response: Response;

  try {
    response = await fetch(`${baseUrl}${route}`, {
      method,
      headers: {
        "Content-Type": "application/json"
      },
      ...(body !== undefined
        ? { body: JSON.stringify(body) }
        : {}),
      signal: AbortSignal.timeout(3000)
    });
  } catch {
    throw new ReplicationError(
      503,
      "Catalog replica is unavailable"
    );
  }

  if (!response.ok) {

    const data = await response.json().catch(() => null);

    throw new ReplicationError(
      response.status,
      data?.error || "Replica request failed"
    );
  }

  return (await response.json()) as Book;
}

// Forward a secondary's update request to the primary.
export async function forwardUpdate(
  id: number,
  changes: CatalogUpdate
): Promise<Book> {

  console.log(
    `[${replicaId}] Forwarding update for book ${id} to primary`
  );

  return replicaRequest(
    primaryUrl,
    `/update/${id}`,
    "PUT",
    changes
  );
}

// Replicate the resulting absolute book state.
export async function replicateBook(
  book: Book
): Promise<void> {

  // Preserve standalone Lab 1 operation when no peer is configured.
  if (!peerUrl) {
    return;
  }

  console.log(
    `[${replicaId}] Replicating book ${book.id} to peer`
  );

  await replicaRequest(
    peerUrl,
    `/internal/replicate/${book.id}`,
    "PUT",
    book
  );

  console.log(
    `[${replicaId}] Peer acknowledged book ${book.id}`
  );
}

// A secondary reads through the primary while replicated writes
// are in progress, avoiding exposure of partially applied updates.
export async function readFromPrimary(
  id: number
): Promise<Book> {

  return replicaRequest(
    primaryUrl,
    `/info/${id}`,
    "GET"
  );
}