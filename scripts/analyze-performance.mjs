import assert from "node:assert/strict";

import { readFile, writeFile } from "node:fs/promises";

import path from "node:path";

import { fileURLToPath } from "node:url";


const directory = path.resolve(

  path.dirname(fileURLToPath(import.meta.url)),

  "../docs/lab2/performance"
);

const modes = ["disabled", "enabled"];

const experiments = [

  "query",

  "purchase",

  "repeated_lookup",

  "inventory_update",

  "post_invalidation_lookup"
];


// Calculate descriptive statistics.

function statistics(values) {

  assert.ok(values.length > 0);

  const sorted = [...values].sort(
    (a, b) => a - b
  );

  const count = sorted.length;

  const average = sorted.reduce(

    (sum, value) => sum + value,

    0

  ) / count;

  const middle = Math.floor(count / 2);

  const median = count % 2 === 0

    ? (sorted[middle - 1] + sorted[middle]) / 2

    : sorted[middle];

  return {

    count,

    average,

    median,

    p95: sorted[
      Math.ceil(count * 0.95) - 1
    ],

    minimum: sorted[0],

    maximum: sorted[count - 1]
  };
}


// Read benchmark CSV files.

async function loadMeasurements(mode) {

  const content = await readFile(

    path.join(directory, `raw-${mode}.csv`),

    "utf8"
  );

  const lines = content.trim().split(/\r?\n/);

  const records = lines.slice(1).map(line => {

    const [

      mode,

      experiment,

      operation,

      bookId,

      status,

      cache,

      replica,

      durationMs

    ] = line.split(",");

    return {

      mode,

      experiment,

      operation,

      bookId: Number(bookId),

      status: Number(status),

      cache,

      replica,

      durationMs: Number(durationMs)
    };
  });

  assert.equal(records.length, 1250);

  for (const item of records) {

    assert.equal(item.mode, mode);

    assert.equal(

      item.status,

      item.operation === "POST" ? 201 : 200
    );

    assert.ok(

      Number.isFinite(item.durationMs) &&

      item.durationMs >= 0
    );
  }

  return records;
}


// Extract catalog-side cache coordination durations.

async function loadCoordination(mode) {

  const content = await readFile(

    path.join(

      directory,

      `coordination-${mode}-logs.txt`
    ),

    "utf8"
  );

  const invalidations = [];

  const completions = [];

  const lines = content.split(/\r?\n/);

  for (const line of lines) {

    const invalidated = line.match(

      /Invalidated book \d+ in ([\d.]+) ms/
    );

    const completed = line.match(

      /Completed book \d+ in ([\d.]+) ms/
    );

    if (invalidated) {

      invalidations.push(
        Number(invalidated[1])
      );
    }

    if (completed) {

      completions.push(
        Number(completed[1])
      );
    }
  }

  assert.equal(invalidations.length, 161);

  assert.equal(completions.length, 161);

  // Exclude one preparation update and ten
  // warm-up purchases.
  // Keep only the 100 measured purchases.

  const measuredInvalidations =
    invalidations.slice(11, 111);

  const measuredCompletions =
    completions.slice(11, 111);

  return measuredInvalidations.map(

    (value, index) => ({

      mode,

      purchase: index + 1,

      invalidationMs: value,

      completionMs:
        measuredCompletions[index],

      totalMs:
        value + measuredCompletions[index]
    })
  );
}


const summaries = [];

const coordinationRecords = [];


for (const mode of modes) {

  const records = await loadMeasurements(mode);

  for (const experiment of experiments) {

    const samples = records.filter(

      item => item.experiment === experiment
    );

    const expectedCount =

      experiment === "query" ? 1000 :

      experiment === "purchase" ? 100 :

      50;

    assert.equal(samples.length, expectedCount);

    const result = statistics(

      samples.map(item => item.durationMs)
    );

    summaries.push({

      mode,

      experiment,

      ...result,

      hits: samples.filter(

        item => item.cache === "HIT"

      ).length,

      misses: samples.filter(

        item => item.cache === "MISS"

      ).length,

      bypasses: samples.filter(

        item => item.cache === "BYPASS"

      ).length,

      backendRequests: samples.filter(

        item => item.replica !== ""

      ).length
    });
  }

  const timings = await loadCoordination(mode);

  coordinationRecords.push(...timings);
}


// Print latency comparisons.

function findSummary(mode, experiment) {

  return summaries.find(

    item =>

      item.mode === mode &&

      item.experiment === experiment
  );
}

console.log("BAZAR BOOKSTORE - PERFORMANCE ANALYSIS");

console.log("");

console.table(

  summaries.map(item => ({

    mode: item.mode,

    experiment: item.experiment,

    count: item.count,

    averageMs: item.average.toFixed(3),

    medianMs: item.median.toFixed(3),

    p95Ms: item.p95.toFixed(3),

    backendRequests: item.backendRequests
  }))
);


for (const experiment of experiments) {

  const disabled = findSummary(

    "disabled",

    experiment
  );

  const enabled = findSummary(

    "enabled",

    experiment
  );

  const reduction = (

    (disabled.average - enabled.average) /

    disabled.average

  ) * 100;

  const speedup =

    disabled.average / enabled.average;

  console.log("");

  console.log(`Comparison: ${experiment}`);

  console.log(

    `Without cache: ${disabled.average.toFixed(3)} ms`
  );

  console.log(

    `With cache: ${enabled.average.toFixed(3)} ms`
  );

  console.log(

    `Latency reduction: ${reduction.toFixed(2)}%`
  );

  console.log(

    `Speedup: ${speedup.toFixed(3)}x`
  );
}


// Analyze coordination overhead.

console.log("");

console.log("CACHE COORDINATION OVERHEAD");

const coordinationSummary = [];

for (const mode of modes) {

  const samples = coordinationRecords.filter(

    item => item.mode === mode
  );

  assert.equal(samples.length, 100);

  const invalidation = statistics(

    samples.map(item => item.invalidationMs)
  );

  const completion = statistics(

    samples.map(item => item.completionMs)
  );

  const combined = statistics(

    samples.map(item => item.totalMs)
  );

  const purchase = findSummary(

    mode,

    "purchase"
  );

  const overheadPercentage =

    combined.average / purchase.average * 100;

  coordinationSummary.push({

    mode,

    samples: samples.length,

    invalidationMs: invalidation.average.toFixed(3),

    completionMs: completion.average.toFixed(3),

    combinedMs: combined.average.toFixed(3),

    combinedP95Ms: combined.p95.toFixed(3),

    percentageOfPurchase:

      overheadPercentage.toFixed(2)
  });
}

console.table(coordinationSummary);


// Save statistical summary.

const summaryColumns = [

  "mode",

  "experiment",

  "count",

  "average",

  "median",

  "p95",

  "minimum",

  "maximum",

  "hits",

  "misses",

  "bypasses",

  "backendRequests"
];

const summaryRows = summaries.map(item =>

  summaryColumns.map(column =>

    typeof item[column] === "number"

      ? item[column].toFixed(6)

      : item[column]

  ).join(",")
);

await writeFile(

  path.join(directory, "summary.csv"),

  [

    summaryColumns.join(","),

    ...summaryRows

  ].join("\n") + "\n",

  "utf8"
);


// Save measured coordination operations.

const coordinationRows = coordinationRecords.map(

  item => [

    item.mode,

    item.purchase,

    item.invalidationMs,

    item.completionMs,

    item.totalMs.toFixed(6)

  ].join(",")
);

await writeFile(

  path.join(directory, "coordination-timings.csv"),

  [

    "mode,purchase,invalidationMs,completionMs,totalMs",

    ...coordinationRows

  ].join("\n") + "\n",

  "utf8"
);


// Save coordination summary.

const overheadColumns = [

  "mode",

  "samples",

  "invalidationMs",

  "completionMs",

  "combinedMs",

  "combinedP95Ms",

  "percentageOfPurchase"
];

await writeFile(

  path.join(directory, "coordination-summary.csv"),

  [

    overheadColumns.join(","),

    ...coordinationSummary.map(item =>

      overheadColumns.map(

        column => item[column]

      ).join(",")
    )

  ].join("\n") + "\n",

  "utf8"
);

console.log("");

console.log("Generated files:");

console.log("summary.csv");

console.log("coordination-timings.csv");

console.log("coordination-summary.csv");

console.log("");

console.log("PERFORMANCE ANALYSIS COMPLETED");