import express from "express";

import {
  CatalogError,
  readCatalog,
  updateBook,
  applyReplicaUpdate
} from "./catalog.js";

import {
  replicaId,
  replicaRole,
  isPrimary,
  readFromPrimary,
  ReplicationError
} from "./replication.js";
import type { Book } from "./catalog.js";
const app = express();


const port = Number(process.env.PORT) || 3001;

app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({
    service: "catalog",
    replica: replicaId,
    role: replicaRole,
    status: "ok"
  });
});



app.get("/search/:topic", async (req, res) => {
  try {
    const topic = req.params.topic.trim().toLowerCase();
    const books = await readCatalog();

    const matches = books
      .filter((book) => book.topic.toLowerCase() === topic)
      .map((book) => ({
        id: book.id,
        title: book.title
      }));

    console.log("Search results:", matches);
    res.json(matches);
  } catch (error) {
    console.error("Failed to search catalog:", error);
    res.status(500).json({ error: "Unable to read catalog" });
  }
});

app.get("/info/:id", async (req, res) => {

  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {

    res.status(400).json({
      error: "Book ID must be a positive integer"
    });

    return;
  }

  try {

    // Until frontend cache coordination is implemented,
    // use the primary for authoritative secondary lookups.
    if (!isPrimary) {

      const book = await readFromPrimary(id);

      res.json(book);

      return;
    }

    const books = await readCatalog();

    const book = books.find(
      (item) => item.id === id
    );

    if (!book) {

      res.status(404).json({
        error: "Book not found"
      });

      return;
    }

    console.log(`[${replicaId}] Book information:`, book);

    res.json(book);

  } catch (error) {

    if (
      error instanceof CatalogError ||
      error instanceof ReplicationError
    ) {

      res.status(error.status).json({
        error: error.message
      });

      return;
    }

    console.error("Failed to read book:", error);

    res.status(500).json({
      error: "Unable to read catalog"
    });
  }
});

app.put("/update/:id", async (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    res.status(400).json({ error: "Book ID must be a positive integer" });
    return;
  }

  const body: unknown = req.body;

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    res.status(400).json({ error: "Expected a JSON object" });
    return;
  }

  const fields = body as Record<string, unknown>;
  const { price, quantityChange } = fields;

  if (
    Object.keys(fields).some(
      (key) => key !== "price" && key !== "quantityChange"
    ) ||
    (price === undefined && quantityChange === undefined)
  ) {
    res.status(400).json({
      error: "Provide price and/or quantityChange only"
    });
    return;
  }

  if (
    price !== undefined &&
    (typeof price !== "number" || !Number.isFinite(price) || price < 0)
  ) {
    res.status(400).json({ error: "Price must be a finite nonnegative number" });
    return;
  }

  if (
    quantityChange !== undefined &&
    (typeof quantityChange !== "number" ||
      !Number.isSafeInteger(quantityChange))
  ) {
    res.status(400).json({ error: "quantityChange must be a safe integer" });
    return;
  }

  try {
    const book = await updateBook(id, {
      ...(typeof price === "number" ? { price } : {}),
      ...(typeof quantityChange === "number" ? { quantityChange } : {})
    });

    console.log("Updated book:", book);
    res.json(book);
  } catch (error) {
    if (
  error instanceof CatalogError ||
  error instanceof ReplicationError
) {
      res.status(error.status).json({ error: error.message });
      return;
    }

    console.error("Failed to update catalog:", error);
    res.status(500).json({ error: "Unable to update catalog" });
  }
});
// Internal REST endpoint used by the primary to synchronize
// the secondary's local database.
app.put("/internal/replicate/:id", async (req, res) => {

  if (isPrimary) {

    res.status(403).json({
      error: "Replication endpoint is secondary-only"
    });

    return;
  }

  const id = Number(req.params.id);

  const book = req.body as Book;

  // Validate the replicated state before writing it.
  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    !book ||
    book.id !== id ||
    typeof book.title !== "string" ||
    typeof book.topic !== "string" ||
    !Number.isSafeInteger(book.quantity) ||
    book.quantity < 0 ||
    typeof book.price !== "number" ||
    !Number.isFinite(book.price) ||
    book.price < 0
  ) {

    res.status(400).json({
      error: "Invalid replicated book state"
    });

    return;
  }

  try {

    const updatedBook = await applyReplicaUpdate(book);

    console.log(
      `[${replicaId}] Applied replicated update for book ${id}`
    );

    res.status(200).json(updatedBook);

  } catch (error) {

    if (error instanceof CatalogError) {

      res.status(error.status).json({
        error: error.message
      });

      return;
    }

    console.error("Replica update failed:", error);

    res.status(500).json({
      error: "Unable to apply replicated update"
    });
  }
});
app.listen(port, "0.0.0.0", () => {
  console.log(`[${replicaId}] Catalog service listening on port ${port}`);
});