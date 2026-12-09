import {
  mkdir,
  readFile,
  writeFile,
  rename
} from "node:fs/promises";

import path from "node:path";

import {
  isPrimary,
  replicateOrder,
  ReplicationError
} from "./replication.js";

export interface Order {
  orderId: number;
  bookId: number;
  title: string;
  price: number;
  timestamp: string;
}

const DATA_DIR = path.resolve(
  process.cwd(),
  "data"
);

const ORDERS_FILE = path.join(
  DATA_DIR,
  "orders.json"
);

// Preserve Lab 1's serialized order writes.
let orderQueue: Promise<void> = Promise.resolve();

let synchronizationFailed = false;

export function requiresRecovery(): boolean {
  return synchronizationFailed;
}

async function readOrders(): Promise<Order[]> {

  try {

    const content = await readFile(
      ORDERS_FILE,
      "utf-8"
    );

    return JSON.parse(content) as Order[];

  } catch (error) {

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return [];
    }

    throw error;
  }
}

// Write a complete temporary file before replacing
// the existing database.
async function writeOrders(
  orders: Order[]
): Promise<void> {

  await mkdir(DATA_DIR, {
    recursive: true
  });

  const temporaryPath = `${ORDERS_FILE}.tmp`;

  await writeFile(
    temporaryPath,
    JSON.stringify(orders, null, 2),
    "utf-8"
  );

  await rename(
    temporaryPath,
    ORDERS_FILE
  );
}

// Only the primary generates new order IDs.
export function saveOrder(
  bookId: number,
  title: string,
  price: number
): Promise<Order> {

  const operation = orderQueue.then(async () => {

    if (!isPrimary) {
      throw new ReplicationError(
        403,
        "Only the primary can create orders"
      );
    }

    if (synchronizationFailed) {
      throw new ReplicationError(
        503,
        "Order service requires synchronization recovery"
      );
    }

    const orders = await readOrders();

    // Generate the next ID using the existing history.
    const order: Order = {

      orderId:
        orders.reduce(
          (max, current) =>
            Math.max(max, current.orderId),
          0
        ) + 1,

      bookId,
      title,
      price,
      timestamp: new Date().toISOString()
    };

    orders.push(order);

    try {

      // Save the same order on the secondary first.
      await replicateOrder(order);

      // Persist the order on the primary.
      await writeOrders(orders);

    } catch (error) {

      // The peer may already have saved the order.
      // Do not continue accepting uncertain writes.
      synchronizationFailed = true;

      console.error(
        "Order synchronization failed:",
        error
      );

      throw new ReplicationError(
        503,
        "Order replication failed; recovery required"
      );
    }

    return order;
  });

  orderQueue = operation.then(
    () => undefined,
    () => undefined
  );

  return operation;
}

// Save the exact order received from the primary.
export function applyReplicaOrder(
  order: Order
): Promise<Order> {

  const operation = orderQueue.then(async () => {

    if (isPrimary) {
      throw new ReplicationError(
        403,
        "Primary cannot accept replica synchronization"
      );
    }

    const orders = await readOrders();

    const existing = orders.find(
      (item) => item.orderId === order.orderId
    );

    // Do not append an identical order twice.
    if (existing) {

      if (
        existing.bookId === order.bookId &&
        existing.title === order.title &&
        existing.price === order.price &&
        existing.timestamp === order.timestamp
      ) {
        return existing;
      }

      throw new ReplicationError(
        409,
        "Conflicting replicated order ID"
      );
    }

    const expectedId =
      orders.reduce(
        (max, current) =>
          Math.max(max, current.orderId),
        0
      ) + 1;

    if (order.orderId !== expectedId) {
      throw new ReplicationError(
        409,
        "Replicated order is out of sequence"
      );
    }

    orders.push(order);

    await writeOrders(orders);

    return order;
  });

  orderQueue = operation.then(
    () => undefined,
    () => undefined
  );

  return operation;
}