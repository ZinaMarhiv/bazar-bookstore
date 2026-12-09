import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  forwardUpdate,
  isPrimary,
  replicateBook,
  ReplicationError
} from "./replication.js";

import { randomUUID } from "node:crypto";

import {
  invalidateCache,
  completeCacheWrite
} from "./cacheClient.js";

export interface Book {
  id: number;
  title: string;
  topic: string;
  quantity: number;
  price: number;
}

export interface CatalogUpdate {
  price?: number;
  quantityChange?: number;
}

const catalogPath = path.resolve(
  __dirname,
  "../data/catalog.json"
);

export class CatalogError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}

// All catalog writes are serialized within each process.
// The primary coordinates the order of distributed writes.
let updateQueue: Promise<void> = Promise.resolve();

let synchronizationFailed = false;

// Read the local database without waiting for the update queue.
// Used internally by operations already holding the queue.
async function readCatalogFile(): Promise<Book[]> {

  const content = await readFile(catalogPath, "utf8");

  return JSON.parse(content) as Book[];
}

// Public local reads wait for any queued updates to finish.
export async function readCatalog(): Promise<Book[]> {

  await updateQueue;

  if (synchronizationFailed) {
    throw new CatalogError(
      503,
      "Catalog requires synchronization recovery"
    );
  }

  return readCatalogFile();
}

// Preserve Lab 1's temporary-file replacement mechanism.
async function writeCatalog(books: Book[]): Promise<void> {

  const temporaryPath = `${catalogPath}.tmp`;

  await writeFile(
    temporaryPath,
    JSON.stringify(books, null, 2),
    "utf8"
  );

  await rename(temporaryPath, catalogPath);
}

// Coordinate inventory and price changes using replication
// and server-push cache invalidation.
export function updateBook(

  id: number,

  changes: CatalogUpdate

): Promise<Book> {

  // All updates are coordinated by the catalog primary.
  if (!isPrimary) {

    return forwardUpdate(id, changes);
  }

  const operation = updateQueue.then(async () => {

    if (synchronizationFailed) {

      throw new CatalogError(

        503,

        "Catalog requires synchronization recovery"
      );
    }

    const books = await readCatalogFile();

    const book = books.find(
      (item) => item.id === id
    );

    if (!book) {

      throw new CatalogError(
        404,
        "Book not found"
      );
    }

    const quantity =
      book.quantity + (changes.quantityChange ?? 0);

    if (
      !Number.isSafeInteger(quantity) ||
      quantity < 0
    ) {

      throw new CatalogError(

        409,

        "Insufficient stock or invalid resulting quantity"
      );
    }

    book.quantity = quantity;

    if (changes.price !== undefined) {

      book.price = changes.price;
    }

    // Identify this particular coordinated write.
    const writeId = randomUUID();

    try {

      // STEP 1:
      // The frontend must acknowledge invalidation
      // before either replica writes its database.
      await invalidateCache(id, writeId);

      console.log(
        `[Consistency] Cache acknowledged invalidation for book ${id}`
      );

    } catch (error) {

      // No database write has been attempted.
      // The frontend may nevertheless have received
      // the invalidation before communication failed.
      synchronizationFailed = true;

      console.error(
        "Cache invalidation failed:",
        error
      );

      throw new ReplicationError(

        503,

        "Cache invalidation failed; no database write attempted"
      );
    }

    try {

      // STEP 2:
      // Synchronize the secondary catalog.
      await replicateBook(book);

      // STEP 3:
      // Save the same state on the primary.
      await writeCatalog(books);

      console.log(
        `[Consistency] Both catalog databases updated for book ${id}`
      );

      // STEP 4:
      // Allow new frontend lookups.
      await completeCacheWrite(id, writeId);

    } catch (error) {

      synchronizationFailed = true;

      // Do not release the pending-write marker when
      // the synchronization outcome is uncertain.
      console.error(
        "Catalog consistency operation failed:",
        error
      );

      throw new ReplicationError(

        503,

        "Catalog consistency failed; recovery required"
      );
    }

    return book;
  });

  updateQueue = operation.then(

    () => undefined,

    () => undefined
  );

  return operation;
}

// Apply the exact book state received from the primary.
export function applyReplicaUpdate(
  updatedBook: Book
): Promise<Book> {

  const operation = updateQueue.then(async () => {

    if (isPrimary) {
      throw new CatalogError(
        403,
        "Primary cannot accept replica synchronization"
      );
    }

    const books = await readCatalogFile();

    const index = books.findIndex(
      (book) => book.id === updatedBook.id
    );

    if (index === -1) {
      throw new CatalogError(
        404,
        "Book not found"
      );
    }

    // Replace the previous state rather than applying
    // the original quantity change again.
    books[index] = updatedBook;

    await writeCatalog(books);

    return updatedBook;
  });

  updateQueue = operation.then(
    () => undefined,
    () => undefined
  );

  return operation;
}