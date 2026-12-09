import assert from "node:assert/strict";

import { writeFile, mkdir } from "node:fs/promises";

import path from "node:path";

import { performance } from "node:perf_hooks";

import { fileURLToPath } from "node:url";


// Benchmark configuration.

const BASE_URL = "http://localhost:3000";

const QUERY_REQUESTS = 1000;

const QUERY_WARMUP = 70;

const PURCHASE_REQUESTS = 100;

const PURCHASE_WARMUP = 10;

const INVALIDATION_CYCLES = 50;

const BOOK_ID = 5;


// Read the requested benchmark mode.

const mode = process.argv[2];

if (mode !== "enabled" && mode !== "disabled") {

  console.error(
    "Usage: node scripts/benchmark.mjs enabled|disabled"
  );

  process.exit(1);
}

const expectedCacheEnabled =
  mode === "enabled";


// Resolve the output directory relative to the script.

const scriptDirectory = path.dirname(
  fileURLToPath(import.meta.url)
);

const outputDirectory = path.resolve(

  scriptDirectory,

  "../docs/lab2/performance"
);

await mkdir(outputDirectory, {
  recursive: true
});


// Store all measured requests.

const records = [];


// Measure a complete HTTP request, including JSON parsing.

async function request(

  route,

  method = "GET",

  body

) {

  const start = performance.now();

  const response = await fetch(

    BASE_URL + route,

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

  const data = await response.json();

  const elapsed = performance.now() - start;

  return {

    status: response.status,

    cache:
      response.headers.get("x-cache") || "",

    replica:
      response.headers.get("x-backend-replica") || "",

    durationMs: elapsed,

    body: data
  };
}


// Save one measured request.

function record(

  experiment,

  operation,

  bookId,

  result

) {

  records.push({

    mode,

    experiment,

    operation,

    bookId,

    status: result.status,

    cache: result.cache,

    replica: result.replica,

    durationMs: result.durationMs
  });
}


// Validate the expected HTTP response.

function requireStatus(result, expected, operation) {

  assert.equal(

    result.status,

    expected,

    `${operation} failed: ${JSON.stringify(result.body)}`
  );
}


// Display statistics for one experiment.

function printSummary(experiment) {

  const samples = records.filter(

    item => item.experiment === experiment
  );

  if (samples.length === 0) {
    return;
  }

  const durations = samples

    .map(item => item.durationMs)

    .sort((a, b) => a - b);

  const count = durations.length;

  const total = durations.reduce(

    (sum, value) => sum + value,

    0
  );

  const average = total / count;

  const middle = Math.floor(count / 2);

  const median = count % 2 === 0

    ? (durations[middle - 1] + durations[middle]) / 2

    : durations[middle];

  const p95 = durations[
    Math.ceil(count * 0.95) - 1
  ];

  const hits = samples.filter(

    item => item.cache === "HIT"
  ).length;

  const misses = samples.filter(

    item => item.cache === "MISS"
  ).length;

  const bypasses = samples.filter(

    item => item.cache === "BYPASS"
  ).length;

  const backendRequests = samples.filter(

    item => item.replica !== ""
  ).length;

  console.log("");

  console.log(`Experiment: ${experiment}`);

  console.log(`Measured requests: ${count}`);

  console.log(
    `Average latency: ${average.toFixed(3)} ms`
  );

  console.log(
    `Median latency: ${median.toFixed(3)} ms`
  );

  console.log(
    `P95 latency: ${p95.toFixed(3)} ms`
  );

  console.log(
    `Minimum latency: ${durations[0].toFixed(3)} ms`
  );

  console.log(
    `Maximum latency: ${durations[count - 1].toFixed(3)} ms`
  );

  console.log(`Cache hits: ${hits}`);

  console.log(`Cache misses: ${misses}`);

  console.log(`Cache bypasses: ${bypasses}`);

  console.log(
    `Requests forwarded to backend: ${backendRequests}`
  );
}


// Save measured requests as CSV.

async function saveResults() {

  const columns = [

    "mode",

    "experiment",

    "operation",

    "bookId",

    "status",

    "cache",

    "replica",

    "durationMs"
  ];

  const rows = records.map(item => [

    item.mode,

    item.experiment,

    item.operation,

    item.bookId,

    item.status,

    item.cache,

    item.replica,

    item.durationMs.toFixed(6)

  ].join(","));

  const content = [

    columns.join(","),

    ...rows

  ].join("\n") + "\n";

  const outputFile = path.join(

    outputDirectory,

    `raw-${mode}.csv`
  );

  await writeFile(

    outputFile,

    content,

    "utf8"
  );

  console.log("");

  console.log(
    `Raw measurements saved: ${outputFile}`
  );

  console.log(
    `Total measured requests: ${records.length}`
  );
}


// Experiment A/B: information lookup performance.

async function benchmarkQueries() {

  console.log("");

  console.log("QUERY BENCHMARK");

  console.log(
    `Warm-up requests: ${QUERY_WARMUP}`
  );

  for (let i = 0; i < QUERY_WARMUP; i++) {

    const id = (i % 7) + 1;

    const result = await request(
      `/info/${id}`
    );

    requireStatus(result, 200, "Query warm-up");
  }

  for (let i = 0; i < QUERY_REQUESTS; i++) {

    const id = (i % 7) + 1;

    const result = await request(
      `/info/${id}`
    );

    requireStatus(result, 200, "Query benchmark");

    assert.equal(

      result.cache,

      expectedCacheEnabled ? "HIT" : "BYPASS"
    );

    assert.equal(result.body.id, id);

    record(

      "query",

      "GET",

      id,

      result
    );

    if ((i + 1) % 250 === 0) {

      console.log(
        `Completed ${i + 1}/${QUERY_REQUESTS} queries`
      );
    }
  }

  printSummary("query");
}


// Experiment C/D: purchase performance.

async function benchmarkPurchases() {

  console.log("");

  console.log("PURCHASE BENCHMARK");

  // Prepare sufficient inventory for warm-up,
  // measured purchases, and later invalidation cycles.

  const preparation = await request(

    `/update/${BOOK_ID}`,

    "PUT",

    { quantityChange: 200 }
  );

  requireStatus(

    preparation,

    200,

    "Inventory preparation"
  );

  console.log(

    "Prepared inventory:",

    preparation.body.quantity
  );

  // Warm up the purchase path.

  for (let i = 0; i < PURCHASE_WARMUP; i++) {

    const lookup = await request(
      `/info/${BOOK_ID}`
    );

    requireStatus(
      lookup, 200, "Purchase warm-up lookup"
    );

    const result = await request(

      `/purchase/${BOOK_ID}`,

      "POST"
    );

    requireStatus(result, 201, "Purchase warm-up");
  }

  console.log("COORDINATION_MEASUREMENT_START");

  // Each purchase is preceded by the same lookup
  // in both configurations.

  for (let i = 0; i < PURCHASE_REQUESTS; i++) {

    const lookup = await request(
      `/info/${BOOK_ID}`
    );

    requireStatus(

      lookup,

      200,

      "Pre-purchase lookup"
    );

    const result = await request(

      `/purchase/${BOOK_ID}`,

      "POST"
    );

    requireStatus(

      result,

      201,

      "Purchase benchmark"
    );

    assert.equal(

      result.body.order.bookId,

      BOOK_ID
    );

    assert.equal(result.cache, "BYPASS");

    record(

      "purchase",

      "POST",

      BOOK_ID,

      result
    );

    if ((i + 1) % 25 === 0) {

      console.log(
        `Completed ${i + 1}/${PURCHASE_REQUESTS} purchases`
      );
    }
  }

  console.log("COORDINATION_MEASUREMENT_END");

  const finalBook = await request(
    `/info/${BOOK_ID}`
  );

  requireStatus(

    finalBook,

    200,

    "Post-purchase lookup"
  );

  assert.equal(finalBook.body.quantity, 100);

  console.log(

    "Remaining quantity:",

    finalBook.body.quantity
  );

  printSummary("purchase");
}


// Experiment E: warm lookup and post-invalidation lookup.

async function benchmarkInvalidation() {

  console.log("");

  console.log("POST-INVALIDATION LOOKUP BENCHMARK");

  for (let i = 0; i < INVALIDATION_CYCLES; i++) {

    // Establish the current book state.

    const initial = await request(
      `/info/${BOOK_ID}`
    );

    requireStatus(

      initial,

      200,

      "Initial lookup"
    );

    // Measure a repeated lookup.

    const repeated = await request(
      `/info/${BOOK_ID}`
    );

    requireStatus(

      repeated,

      200,

      "Repeated lookup"
    );

    assert.equal(

      repeated.cache,

      expectedCacheEnabled ? "HIT" : "BYPASS"
    );

    record(

      "repeated_lookup",

      "GET",

      BOOK_ID,

      repeated
    );

    // Modify inventory using the existing catalog API.

    const update = await request(

      `/update/${BOOK_ID}`,

      "PUT",

      { quantityChange: 1 }
    );

    requireStatus(

      update,

      200,

      "Invalidation update"
    );

    assert.equal(

      update.body.quantity,

      initial.body.quantity + 1
    );

    record(

      "inventory_update",

      "PUT",

      BOOK_ID,

      update
    );

    // The next lookup must retrieve updated information.

    const subsequent = await request(
      `/info/${BOOK_ID}`
    );

    requireStatus(

      subsequent,

      200,

      "Post-invalidation lookup"
    );

    assert.equal(

      subsequent.cache,

      expectedCacheEnabled ? "MISS" : "BYPASS"
    );

    assert.equal(

      subsequent.body.quantity,

      update.body.quantity
    );

    record(

      "post_invalidation_lookup",

      "GET",

      BOOK_ID,

      subsequent
    );

    if ((i + 1) % 10 === 0) {

      console.log(
        `Completed ${i + 1}/${INVALIDATION_CYCLES} invalidation cycles`
      );
    }
  }

  printSummary("repeated_lookup");

  printSummary("inventory_update");

  printSummary("post_invalidation_lookup");
}


// Execute all benchmark phases.

async function main() {

  console.log("BAZAR BOOKSTORE - PERFORMANCE EVALUATION");

  console.log(`Cache mode: ${mode}`);

  console.log(`Node.js version: ${process.version}`);

  console.log(`Client platform: ${process.platform}`);

  console.log(`Started: ${new Date().toISOString()}`);

  const health = await request("/health");

  requireStatus(health, 200, "Frontend health");

  const stats = await request("/cache/stats");

  requireStatus(stats, 200, "Cache statistics");

  assert.equal(

    stats.body.enabled,

    expectedCacheEnabled,

    "Incorrect CACHE_ENABLED configuration"
  );

  assert.equal(

    stats.body.size,

    0,

    "Benchmark requires an initially empty cache"
  );

  const book = await request(
    `/info/${BOOK_ID}`
  );

  requireStatus(book, 200, "Initial book validation");

  assert.equal(

    book.body.quantity,

    10,

    "Benchmark requires initialized inventory"
  );

  await benchmarkQueries();

  await benchmarkPurchases();

  await benchmarkInvalidation();

  const finalBook = await request(
    `/info/${BOOK_ID}`
  );

  requireStatus(finalBook, 200, "Final book validation");

  assert.equal(finalBook.body.quantity, 150);

  console.log("");

  console.log("FINAL BOOK STATE");

  console.log(finalBook.body);

  const finalStats = await request("/cache/stats");

  console.log("");

  console.log("FINAL CACHE STATISTICS");

  console.log(

    JSON.stringify(finalStats.body, null, 2)
  );

  assert.equal(

    finalStats.body.pendingWriteIds.length,

    0
  );

  assert.equal(records.length, 1250);

  await saveResults();

  console.log("");

  console.log(`Finished: ${new Date().toISOString()}`);

  console.log("ALL BENCHMARK EXPERIMENTS COMPLETED");
}

main().catch(error => {

  console.error("BENCHMARK FAILED");

  console.error(error);

  process.exitCode = 1;
});