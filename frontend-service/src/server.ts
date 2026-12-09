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

    // Step 1: Check the in-memory cache.
    const cachedBook = bookCache.get(bookId);

    if (cachedBook !== undefined) {

      console.log(
        `[Cache HIT] Book ${bookId}`
      );

      res.setHeader("X-Cache", "HIT");

      res.status(200).json(cachedBook);

      return;
    }

    // Step 2: Cache miss or caching disabled.
    const cacheStatus =
      bookCache.enabled ? "MISS" : "BYPASS";

    res.setHeader("X-Cache", cacheStatus);

    console.log(
      `[Cache ${cacheStatus}] Book ${bookId}`
    );

    // Step 3: Select a catalog replica.
    const target = catalogBalancer.next();

    console.log(
      `[Load Balancer] GET /info/${bookId} -> ${target}`
    );

    res.setHeader(
      "X-Backend-Replica",
      target
    );

    // Step 4: Request the book from the backend.
    const result = await callBackend(
      target,
      `/info/${bookId}`
    );

    // Step 5: Cache only successful book lookups.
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

    // Step 6: Return the backend response.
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