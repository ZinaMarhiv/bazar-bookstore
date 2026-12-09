import express from "express";

import {
  BackendError,
  callBackend
} from "./backendClient.js";

import {
  RoundRobinLoadBalancer,
  parseReplicaUrls
} from "./loadBalancer.js";

import { BookCache } from "./cache.js";

import type { CachedBook } from "./cache.js";
const app = express();

const port = Number(process.env.PORT) || 3000;

// Maintain compatibility with the original Lab 1
// single-backend environment configuration.
const catalogReplicas = parseReplicaUrls(
  process.env.CATALOG_URLS,
  process.env.CATALOG_URL || "http://localhost:3001"
);

const orderReplicas = parseReplicaUrls(
  process.env.ORDER_URLS,
  process.env.ORDER_URL || "http://localhost:3002"
);

// Each backend service has its own round-robin counter.
const catalogBalancer =
  new RoundRobinLoadBalancer(catalogReplicas);

const orderBalancer =
  new RoundRobinLoadBalancer(orderReplicas);
// Enable caching through environment configuration.
// Disabled by default until cache invalidation is implemented.
const cacheEnabled =
  process.env.CACHE_ENABLED === "true";

const bookCache =
  new BookCache(cacheEnabled);

// Shared token for internal cache coordination requests.
const internalToken =
  process.env.INTERNAL_TOKEN || "";

app.use(express.json());

app.get("/health", (_req, res) => {

  res.json({
    service: "frontend",
    status: "ok"
  });
});
// Expose cache statistics for laboratory experiments.
app.get("/cache/stats", (_req, res) => {

  res.json(
    bookCache.getStats()
  );
});

// Catalog calls this endpoint before database writes.
app.post(
  "/internal/cache/invalidate/:id",
  (req, res) => {

    if (
      !internalToken ||
      req.get("X-Internal-Token") !== internalToken
    ) {

      res.status(403).json({
        error: "Internal request required"
      });

      return;
    }

    const id = Number(req.params.id);

    const writeId = req.body?.writeId;

    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      typeof writeId !== "string" ||
      writeId.length === 0
    ) {

      res.status(400).json({
        error: "Invalid cache invalidation request"
      });

      return;
    }

    if (!bookCache.beginWrite(id, writeId)) {

      res.status(409).json({
        error: "Another update is in progress"
      });

      return;
    }

    console.log(
      `[Cache INVALIDATE] Book ${id}, write=${writeId}`
    );

    res.status(200).json({
      message: "Cache invalidated",
      bookId: id
    });
  }
);

// Catalog calls this after both replica writes succeed.
app.post(
  "/internal/cache/complete/:id",
  (req, res) => {

    if (
      !internalToken ||
      req.get("X-Internal-Token") !== internalToken
    ) {

      res.status(403).json({
        error: "Internal request required"
      });

      return;
    }

    const id = Number(req.params.id);

    const writeId = req.body?.writeId;

    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      typeof writeId !== "string" ||
      writeId.length === 0
    ) {

      res.status(400).json({
        error: "Invalid completion request"
      });

      return;
    }

    if (!bookCache.endWrite(id, writeId)) {

      res.status(409).json({
        error: "No matching pending write"
      });

      return;
    }

    console.log(
      `[Cache COMPLETE] Book ${id}, write=${writeId}`
    );

    res.status(200).json({
      message: "Cache coordination completed",
      bookId: id
    });
  }
);

// Distribute search requests across catalog replicas.
app.get("/search/:topic", async (req, res) => {

  try {

    const topic = encodeURIComponent(req.params.topic);
    res.setHeader("X-Cache", "BYPASS");
    const target = catalogBalancer.next();

    console.log(
      `[Load Balancer] GET /search/${topic} -> ${target}`
    );

    res.setHeader("X-Backend-Replica", target);

    const result = await callBackend(
      target,
      `/search/${topic}`
    );

    console.log("Search response:", result.body);

    res.status(result.status).json(result.body);

  } catch (error) {

    if (error instanceof BackendError) {

      res.status(error.status).json({
        error: error.message
      });

      return;
    }

    console.error("Search failed:", error);

    res.status(500).json({
      error: "Unable to complete search"
    });
  }
});

// Check the cache before forwarding information requests.
// Serve consistent book information from the cache
// or from a selected catalog replica.
app.get("/info/:id", async (req, res) => {

  const bookId = Number(req.params.id);

  if (
    !Number.isSafeInteger(bookId) ||
    bookId <= 0
  ) {

    res.status(400).json({
      error: "Book ID must be a positive integer"
    });

    return;
  }

  try {

    // Do not serve information during a replicated write.
    if (bookCache.isWriting(bookId)) {

      bookCache.recordBlockedLookup();

      res.setHeader("X-Cache", "BLOCKED");

      res.setHeader("Retry-After", "1");

      res.status(503).json({
        error: "Book update in progress; retry lookup"
      });

      return;
    }

    // Check whether a valid cached entry exists.
    const cachedBook = bookCache.get(bookId);

    if (cachedBook !== undefined) {

      console.log(
        `[Cache HIT] Book ${bookId}`
      );

      res.setHeader("X-Cache", "HIT");

      res.status(200).json(cachedBook);

      return;
    }

    // Remember the generation before contacting a replica.
    const generation =
      bookCache.getGeneration(bookId);

    const cacheStatus =
      bookCache.enabled ? "MISS" : "BYPASS";

    res.setHeader("X-Cache", cacheStatus);

    console.log(
      `[Cache ${cacheStatus}] Book ${bookId}`
    );

    const target = catalogBalancer.next();

    console.log(
      `[Load Balancer] GET /info/${bookId} -> ${target}`
    );

    res.setHeader(
      "X-Backend-Replica",
      target
    );

    const result = await callBackend(
      target,
      `/info/${bookId}`
    );

    // An invalidation may have arrived while the
    // backend lookup was in progress.
    if (
      !bookCache.isCurrent(bookId, generation)
    ) {

      bookCache.recordDiscardedResponse();

      console.log(
        `[Cache DISCARD] Outdated lookup for book ${bookId}`
      );

      res.setHeader("X-Cache", "DISCARDED");

      res.setHeader("Retry-After", "1");

      res.status(503).json({
        error: "Book changed during lookup; retry"
      });

      return;
    }

    // Store only successful and current responses.
    if (result.status === 200) {

      bookCache.set(
        bookId,
        result.body as CachedBook
      );

      if (bookCache.enabled) {

        console.log(
          `[Cache STORE] Book ${bookId}`
        );
      }
    }

    res.status(result.status).json(result.body);

  } catch (error) {

    if (error instanceof BackendError) {

      res.status(error.status).json({
        error: error.message
      });

      return;
    }

    console.error(
      "Information request failed:",
      error
    );

    res.status(500).json({
      error: "Unable to retrieve book information"
    });
  }
});

// Distribute purchase requests across order replicas.
app.post("/purchase/:id", async (req, res) => {

  try {

    const id = encodeURIComponent(req.params.id);
    res.setHeader("X-Cache", "BYPASS");

    const target = orderBalancer.next();

    console.log(
      `[Load Balancer] POST /purchase/${id} -> ${target}`
    );

    res.setHeader("X-Backend-Replica", target);

    const result = await callBackend(
      target,
      `/purchase/${id}`,
      "POST"
    );

    console.log("Purchase response:", result.body);

    res.status(result.status).json(result.body);

  } catch (error) {

    if (error instanceof BackendError) {

      res.status(error.status).json({
        error: error.message
      });

      return;
    }

    console.error("Purchase request failed:", error);

    res.status(500).json({
      error: "Unable to process purchase"
    });
  }
});
// Forward inventory and price updates to a catalog replica.
// Updates must never be served from the cache.
app.put("/update/:id", async (req, res) => {

  try {

    const id =
      encodeURIComponent(req.params.id);

    const target = catalogBalancer.next();

    res.setHeader("X-Cache", "BYPASS");

    res.setHeader(
      "X-Backend-Replica",
      target
    );

    console.log(
      `[Load Balancer] PUT /update/${id} -> ${target}`
    );

    const result = await callBackend(

      target,

      `/update/${id}`,

      "PUT",

      req.body
    );

    res.status(result.status).json(
      result.body
    );

  } catch (error) {

    if (error instanceof BackendError) {

      res.status(error.status).json({
        error: error.message
      });

      return;
    }

    console.error(
      "Catalog update failed:",
      error
    );

    res.status(500).json({
      error: "Unable to update catalog"
    });
  }
});

app.listen(port, "0.0.0.0", () => {

  console.log(
    `Frontend service listening on port ${port}`
  );

  console.log(
    "Catalog replicas:",
    catalogReplicas
  );

  console.log(
    "Order replicas:",
    orderReplicas
  );

  console.log(
    "Cache enabled:",
    cacheEnabled
  );
});