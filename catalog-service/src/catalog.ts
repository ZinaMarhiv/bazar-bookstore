import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  forwardUpdate,
  isPrimary,
  replicateBook,
  ReplicationError
} from "./replication.js";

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

// Coordinate an inventory or price update.
export function updateBook(
  id: number,
  changes: CatalogUpdate
): Promise<Book> {

  // The secondary must not calculate independent updates.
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

    try {

      // Synchronize the secondary before confirming success.
      await replicateBook(book);

      // Persist the same state on the primary.
      await writeCatalog(books);

    } catch (error) {

      // A network or storage failure may leave replicas
      // inconsistent. Stop accepting further writes.
      synchronizationFailed = true;

      console.error(
        "Catalog synchronization failed:",
        error
      );

      throw new ReplicationError(
        503,
        "Catalog replication failed; recovery required"
      );
    }

    return book;
  });

  // Keep the queue usable after ordinary validation errors.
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