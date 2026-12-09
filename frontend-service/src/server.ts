import express from "express";

import {
  BackendError,
  callBackend
} from "./backendClient.js";

import {
  RoundRobinLoadBalancer,
  parseReplicaUrls
} from "./loadBalancer.js";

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

app.use(express.json());

app.get("/health", (_req, res) => {

  res.json({
    service: "frontend",
    status: "ok"
  });
});

// Distribute search requests across catalog replicas.
app.get("/search/:topic", async (req, res) => {

  try {

    const topic = encodeURIComponent(req.params.topic);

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

// Distribute information requests across catalog replicas.
app.get("/info/:id", async (req, res) => {

  try {

    const id = encodeURIComponent(req.params.id);

    const target = catalogBalancer.next();

    console.log(
      `[Load Balancer] GET /info/${id} -> ${target}`
    );

    res.setHeader("X-Backend-Replica", target);

    const result = await callBackend(
      target,
      `/info/${id}`
    );

    console.log("Information response:", result.body);

    res.status(result.status).json(result.body);

  } catch (error) {

    if (error instanceof BackendError) {

      res.status(error.status).json({
        error: error.message
      });

      return;
    }

    console.error("Information request failed:", error);

    res.status(500).json({
      error: "Unable to retrieve book information"
    });
  }
});

// Distribute purchase requests across order replicas.
app.post("/purchase/:id", async (req, res) => {

  try {

    const id = encodeURIComponent(req.params.id);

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
});