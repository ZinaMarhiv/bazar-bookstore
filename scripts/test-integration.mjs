import assert from "node:assert/strict";

import { readFile } from "node:fs/promises";

const BASE_URL = "http://localhost:3000";

let passed = 0;

async function request(path, method = "GET", body) {

  const response = await fetch(

    BASE_URL + path,

    {

      method,

      ...(body !== undefined
        ? {

            headers: {
              "Content-Type": "application/json"
            },

            body: JSON.stringify(body)
          }
        : {}),

      signal: AbortSignal.timeout(35000)
    }
  );

  return {

    status: response.status,

    cache: response.headers.get("x-cache"),

    replica:
      response.headers.get("x-backend-replica"),

    body: await response.json()
  };
}

async function test(name, operation) {

  try {

    await operation();

    passed++;

    console.log(`[PASS] ${name}`);

  } catch (error) {

    console.error(`[FAIL] ${name}`);

    throw error;
  }
}

async function readDatabase(relativePath) {

  const content = await readFile(

    new URL(
      `../replica-data/${relativePath}`,
      import.meta.url
    ),

    "utf8"
  );

  return JSON.parse(content);
}

async function main() {

  console.log("BAZAR BOOKSTORE - FINAL INTEGRATION TEST");

  console.log("");


  await test("Frontend health endpoint", async () => {

    const result = await request("/health");

    assert.equal(result.status, 200);

    assert.equal(result.body.status, "ok");
  });


  await test("Cache is enabled and initially empty", async () => {

    const result = await request("/cache/stats");

    assert.equal(result.body.enabled, true);

    assert.equal(result.body.size, 0);
  });


  await test("All seven books are available", async () => {

    const ds = await request(
      "/search/distributed%20systems"
    );

    const undergraduate = await request(
      "/search/undergraduate%20school"
    );

    assert.equal(ds.status, 200);

    assert.equal(undergraduate.status, 200);

    assert.equal(ds.body.length, 3);

    assert.equal(undergraduate.body.length, 4);

    const ids = [
      ...ds.body,
      ...undergraduate.body
    ].map(book => book.id);

    assert.equal(new Set(ids).size, 7);

    console.log("  Distributed systems books: 3");

    console.log("  Undergraduate school books: 4");
  });


  await test("Unknown topic returns an empty list", async () => {

    const result = await request("/search/unknown");

    assert.equal(result.status, 200);

    assert.deepEqual(result.body, []);
  });


  await test("Invalid and unknown lookup IDs", async () => {

    const invalid = await request("/info/abc");

    const unknown = await request("/info/999");

    assert.equal(invalid.status, 400);

    assert.equal(unknown.status, 404);
  });


  await test("Invalid and unknown purchase IDs", async () => {

    const invalid = await request(
      "/purchase/abc",
      "POST"
    );

    const unknown = await request(
      "/purchase/999",
      "POST"
    );

    assert.equal(invalid.status, 400);

    assert.equal(unknown.status, 404);
  });


  await test("Invalid inventory update is rejected", async () => {

    const result = await request(

      "/update/5",

      "PUT",

      { quantityChange: -100 }
    );

    assert.equal(result.status, 409);
  });


  await test("Book information is cached correctly", async () => {

    const first = await request("/info/5");

    const second = await request("/info/5");

    assert.equal(first.status, 200);

    assert.equal(first.cache, "MISS");

    assert.equal(first.body.quantity, 10);

    assert.equal(second.cache, "HIT");

    assert.equal(second.replica, null);

    assert.deepEqual(first.body, second.body);
  });


  await test("Prepare three available copies for concurrency test", async () => {

    const update = await request(

      "/update/5",

      "PUT",

      { quantityChange: -7 }
    );

    assert.equal(update.status, 200);

    assert.equal(update.body.quantity, 3);

    const first = await request("/info/5");

    const second = await request("/info/5");

    assert.equal(first.cache, "MISS");

    assert.equal(second.cache, "HIT");

    assert.equal(second.body.quantity, 3);

    console.log("  Available copies: 3");
  });


  await test("Cache-enabled concurrent purchases prevent overselling", async () => {

    const results = await Promise.all(

      Array.from(

        { length: 10 },

        () => request("/purchase/5", "POST")
      )
    );

    const successful = results.filter(
      result => result.status === 201
    );

    const rejected = results.filter(
      result => result.status === 409
    );

    const unexpected = results.filter(

      result =>
        result.status !== 201 &&
        result.status !== 409
    );

    const order1 = results.filter(

      result =>
        result.replica === "http://order-1:3002"
    );

    const order2 = results.filter(

      result =>
        result.replica === "http://order-2:3002"
    );

    console.log(
      "  Concurrent requests:", results.length
    );

    console.log(
      "  Successful purchases:", successful.length
    );

    console.log(
      "  Rejected purchases:", rejected.length
    );

    console.log(
      "  Unexpected responses:", unexpected.length
    );

    console.log(
      "  Order 1 requests:", order1.length
    );

    console.log(
      "  Order 2 requests:", order2.length
    );

    assert.equal(successful.length, 3);

    assert.equal(rejected.length, 7);

    assert.equal(unexpected.length, 0);

    assert.equal(order1.length, 5);

    assert.equal(order2.length, 5);

    const orderIds = successful.map(

      result => result.body.order.orderId
    );

    assert.equal(
      new Set(orderIds).size,
      3
    );

    console.log("  Generated order IDs:", orderIds);
  });


  await test("Post-purchase lookup returns zero stock", async () => {

    const first = await request("/info/5");

    const second = await request("/info/5");

    assert.equal(first.status, 200);

    assert.equal(first.cache, "MISS");

    assert.equal(first.body.quantity, 0);

    assert.equal(second.cache, "HIT");

    assert.equal(second.body.quantity, 0);

    console.log("  Final cached quantity: 0");
  });


  await test("Out-of-stock purchase preserves valid cache", async () => {

    const rejected = await request(
      "/purchase/5",
      "POST"
    );

    assert.equal(rejected.status, 409);

    const book = await request("/info/5");

    assert.equal(book.cache, "HIT");

    assert.equal(book.body.quantity, 0);
  });


  await test("Catalog replica databases are identical", async () => {

    const first = await readDatabase(
      "catalog-1/catalog.json"
    );

    const second = await readDatabase(
      "catalog-2/catalog.json"
    );

    assert.deepEqual(first, second);

    const book = first.find(
      item => item.id === 5
    );

    assert.equal(book.quantity, 0);

    assert.equal(book.price, 45);

    console.log("  Catalog 1 quantity:", book.quantity);

    console.log("  Catalog 2 quantity:", book.quantity);
  });


  await test("Order replica databases are identical", async () => {

    const first = await readDatabase(
      "order-1/orders.json"
    );

    const second = await readDatabase(
      "order-2/orders.json"
    );

    assert.deepEqual(first, second);

    assert.equal(first.length, 13);

    const ids = first.map(
      order => order.orderId
    );

    assert.equal(
      new Set(ids).size,
      first.length
    );

    assert.equal(
      Math.max(...ids),
      13
    );

    console.log("  Total orders:", first.length);

    console.log("  Unique order IDs:", new Set(ids).size);

    console.log("  Duplicate IDs: 0");
  });


  await test("All cache write markers were released", async () => {

    const result = await request("/cache/stats");

    assert.equal(
      result.body.pendingWriteIds.length,
      0
    );

    assert.equal(
      result.body.invalidations,
      4
    );

    console.log("  Final cache statistics:");

    console.log(
      JSON.stringify(result.body, null, 2)
    );
  });


  console.log("");

  console.log(`Total tests passed: ${passed}/15`);

  console.log("ALL INTEGRATION TESTS PASSED");
}

main().catch(error => {

  console.error(error);

  process.exitCode = 1;
});