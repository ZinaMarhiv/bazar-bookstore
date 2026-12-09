import express, {
  Request,
  Response
} from "express";

import {
  CatalogRequestError,
  getBook,
  decrementStock,
  restoreStock
} from "./catalogClient.js";

import {
  saveOrder,
  applyReplicaOrder,
  requiresRecovery
} from "./orderStore.js";

import type { Order } from "./orderStore.js";

import {
  replicaId,
  replicaRole,
  isPrimary,
  forwardPurchase,
  checkPeer,
  ReplicationError
} from "./replication.js";

import type {
  PurchaseResult
} from "./replication.js";

const app = express();

const PORT =
  Number(process.env.PORT) || 3002;

app.use(express.json());

// Coordinate complete purchase workflows
// on the primary.
let purchaseQueue: Promise<void> =
  Promise.resolve();

let purchaseRecoveryRequired = false;

app.get(
  "/health",
  (_req: Request, res: Response) => {

    res.status(200).json({

      service: "order-service",
      replica: replicaId,
      role: replicaRole,
      status:
        requiresRecovery() || purchaseRecoveryRequired
          ? "recovery-required"
          : "ok"
    });
  }
);

// Execute a purchase exactly once on the primary.
async function processPurchase(
  id: number
): Promise<PurchaseResult> {

  if (requiresRecovery() || purchaseRecoveryRequired) {

    throw new ReplicationError(
      503,
      "Order service requires synchronization recovery"
    );
  }

  // Avoid changing inventory if the order peer
  // is already unavailable.
  await checkPeer();

  const book = await getBook(id);

  if (book.quantity <= 0) {

    throw new CatalogRequestError(
      409,
      "Book is out of stock"
    );
  }

  // The catalog primary synchronizes this decrement
  // across both catalog databases.
  const updatedBook = await decrementStock(id);

  let order: Order;

  try {

    order = await saveOrder(
      updatedBook.id,
      updatedBook.title,
      updatedBook.price
    );

  } catch (saveError) {

    console.error(
      "Failed to save order:",
      saveError
    );

    // If replication was attempted and its outcome
    // is uncertain, do not automatically restore stock.
    // The secondary may already contain the order.
    if (requiresRecovery()) {

      purchaseRecoveryRequired = true;

      throw new ReplicationError(
        503,
        "Purchase outcome is uncertain; recovery required"
      );
    }

    // Preserve Lab 1 compensation for failures known
    // to have occurred before order replication.
    try {

      await restoreStock(id);

      console.log(
        `[${replicaId}] Restored stock for book ${id}`
      );

    } catch (restoreError) {

      purchaseRecoveryRequired = true;

      console.error(
        `CRITICAL: Could not restore stock for book ${id}`,
        restoreError
      );

      throw new ReplicationError(
        503,
        "Stock compensation failed; recovery required"
      );
    }

    throw new ReplicationError(
      500,
      "Unable to save order"
    );
  }

  console.log(
    `[${replicaId}] bought book ${updatedBook.title}`
  );

  return {

    message: `bought book ${updatedBook.title}`,
    order
  };
}

// Serialize complete purchase workflows.
function queuePurchase(
  id: number
): Promise<PurchaseResult> {

  const operation = purchaseQueue.then(
    () => processPurchase(id)
  );

  purchaseQueue = operation.then(
    () => undefined,
    () => undefined
  );

  return operation;
}

app.post(
  "/purchase/:id",
  async (req: Request, res: Response) => {

    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {

      res.status(400).json({

        error: "Book ID must be a positive integer"
      });

      return;
    }

    try {

      const result = isPrimary

        ? await queuePurchase(id)

        : await forwardPurchase(id);

      res.status(201).json(result);

    } catch (error) {

      if (
        error instanceof CatalogRequestError ||
        error instanceof ReplicationError
      ) {

        res.status(error.status).json({

          error: error.message
        });

        return;
      }

      console.error(
        "Purchase failed:",
        error
      );

      res.status(500).json({

        error: "Unable to complete purchase"
      });
    }
  }
);

// Internal endpoint for order synchronization.
app.put(
  "/internal/replicate/:id",
  async (req: Request, res: Response) => {

    if (isPrimary) {

      res.status(403).json({

        error: "Replication endpoint is secondary-only"
      });

      return;
    }

    const id = Number(req.params.id);

    const order = req.body as Order;

    if (

      !Number.isSafeInteger(id) ||
      id <= 0 ||

      !order ||
      order.orderId !== id ||

      !Number.isSafeInteger(order.bookId) ||
      order.bookId <= 0 ||

      typeof order.title !== "string" ||

      typeof order.price !== "number" ||
      !Number.isFinite(order.price) ||
      order.price < 0 ||

      typeof order.timestamp !== "string" ||
      !Number.isFinite(
        Date.parse(order.timestamp)
      )

    ) {

      res.status(400).json({

        error: "Invalid replicated order"
      });

      return;
    }

    try {

      const savedOrder =
        await applyReplicaOrder(order);

      console.log(
        `[${replicaId}] Applied replicated order ${id}`
      );

      res.status(200).json(savedOrder);

    } catch (error) {

      if (error instanceof ReplicationError) {

        res.status(error.status).json({

          error: error.message
        });

        return;
      }

      console.error(
        "Order replication failed:",
        error
      );

      res.status(500).json({

        error: "Unable to apply replicated order"
      });
    }
  }
);

app.listen(PORT, "0.0.0.0", () => {

  console.log(
    `[${replicaId}] Order Service running on port ${PORT}`
  );
});