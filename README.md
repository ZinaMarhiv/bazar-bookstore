# Bazar.com - Distributed Bookstore

Distributed Operating Systems lab project built by a two-person team.

## Stack

- Node.js, Express, and TypeScript
- JSON files for persistent storage
- Docker Compose
- HTTP REST APIs with JSON responses

## Services

| Service | Responsibility | Instances | Container port |
| --- | --- | --- | --- |
| frontend-service | Public API, load balancing and in-memory caching | 1 | 3000 |
| catalog-service | Book catalog, inventory and database replication | 2 | 3001 |
| order-service | Purchase processing and order replication | 2 | 3002 |

The frontend uses round-robin load balancing to distribute
backend requests across catalog and order replicas.

Successful book information lookups are cached in memory.
Cache hits avoid backend communication.

Catalog and order writes are coordinated by their
respective primary replicas and synchronously replicated
using internal REST APIs.

Catalog writes trigger server-push cache invalidation
before either catalog database is modified.

## Run with Docker

Install and start Docker Desktop with Linux containers enabled.

From the repository root, initialize the independent replica databases:

```powershell
.\scripts\initialize-data.ps1
docker compose up --build -d
docker compose ps
```

The Compose project is named `bazar-bookstore`.
Only the frontend is published to the host at http://localhost:3000.
Port 3000 must be available.

View logs:

```powershell
docker compose logs --tail 30
```

Stop and remove the project containers and network:

```powershell
docker compose down
```

## API examples

Run these commands in PowerShell:

```powershell
Invoke-RestMethod "http://localhost:3000/health"

Invoke-RestMethod "http://localhost:3000/search/distributed%20systems"

Invoke-RestMethod "http://localhost:3000/info/2"

Invoke-RestMethod -Method Post -Uri "http://localhost:3000/purchase/2"
```

Each successful purchase creates an order and decreases stock by one.

# Replenish book inventory
Invoke-RestMethod `
    -Method Put `
    -Uri "http://localhost:3000/update/5" `
    -ContentType "application/json" `
    -Body '{"quantityChange":5}'

# Update a book price
Invoke-RestMethod `
    -Method Put `
    -Uri "http://localhost:3000/update/5" `
    -ContentType "application/json" `
    -Body '{"price":60}'

# Inspect cache statistics
Invoke-RestMethod "http://localhost:3000/cache/stats"

## Cache configuration

The frontend includes an optional in-memory cache for
book information requests (`GET /info/:id`).

Enable caching:

```powershell
$env:CACHE_ENABLED = "true"
docker compose up -d --no-deps --force-recreate frontend
```

Disable caching:

```powershell
$env:CACHE_ENABLED = "false"
docker compose up -d --no-deps --force-recreate frontend
```

View cache statistics:

```powershell
Invoke-RestMethod "http://localhost:3000/cache/stats"
```

Caching is enabled by default in Docker Compose.

The catalog primary invalidates cached information
before performing replicated database writes.

The frontend temporarily blocks conflicting lookups
while a book update is in progress.

Generation counters prevent responses from older
lookup operations from repopulating the cache.

Conflicting lookups may return HTTP 503 with a
Retry-After header.

Cache coordination remains active when caching is
disabled to preserve consistency between replicas.

## Persistent data

The original database files are used as initialization data:

- `catalog-service/data/catalog.json`
- `order-service/data/orders.json`

Lab 2 uses four independent runtime databases:

- `replica-data/catalog-1/catalog.json`
- `replica-data/catalog-2/catalog.json`
- `replica-data/order-1/orders.json`
- `replica-data/order-2/orders.json`

Docker Compose bind-mounts a separate data directory
into each backend replica.

Runtime data survives container removal and recreation
and is excluded from Git.

The initialization script creates missing databases
without overwriting existing data.

To reset all runtime databases for a new experiment,
stop the containers first and run:

```powershell
docker compose down
.\scripts\initialize-data.ps1 -Reset
docker compose up -d
```

Resetting the databases discards runtime inventory changes
and purchase history.

## Verified checks

- All three Docker images build and services start.
- Search and book information work through the frontend.
- A purchase through the frontend creates an order and decreases stock by one.
- Invalid and unknown purchase IDs return the expected error messages.
- An unavailable order service produces HTTP 503 from the frontend.
- Catalog stock and order history survive container removal and recreation.
- Five concurrent catalog decrements with three copies available produce
  three successes, two HTTP 409 rejections, and final stock zero.

## Automated testing

Run cache consistency unit tests:

```powershell
cd frontend-service
npm ci
npm run build
cd ..
node scripts/test-cache-consistency.mjs
```

Run the full integration test from a clean database state:

```powershell
docker compose down
.\scripts\initialize-data.ps1 -Reset
$env:CACHE_ENABLED = "true"
docker compose up --build -d
```

Once the frontend health endpoint is responding:

```powershell
node scripts/test-integration.mjs
```

The integration test modifies inventory and order history.
Reset the runtime databases before repeating the test.

The reset operation discards previous runtime changes.

## Performance evaluation

The performance benchmark compares the replicated bookstore
with caching enabled and disabled.

Each configuration measures:

- 1,000 information lookup requests.
- 100 successful purchase requests.
- 50 repeated lookup requests.
- 50 inventory updates.
- 50 post-invalidation lookup requests.

Warm-up and preparation operations are excluded from
the measured response times.

### Benchmark with caching disabled

```powershell
docker compose down
.\scripts\initialize-data.ps1 -Reset
$env:CACHE_ENABLED = "false"
docker compose up --build -d
```

Once the frontend health endpoint is responding:

```powershell
node scripts/benchmark.mjs disabled
```

Preserve the coordination measurements before removing
the containers:

```powershell
docker compose logs --no-color catalog-1 |
    Select-String -SimpleMatch "[Cache Coordination]" |
    Out-File -Encoding utf8 docs/lab2/performance/coordination-disabled-logs.txt
```

### Benchmark with caching enabled

```powershell
docker compose down
.\scripts\initialize-data.ps1 -Reset
$env:CACHE_ENABLED = "true"
docker compose up -d
```

Once the frontend health endpoint is responding:

```powershell
node scripts/benchmark.mjs enabled
```

Preserve the coordination measurements:

```powershell
docker compose logs --no-color catalog-1 |
    Select-String -SimpleMatch "[Cache Coordination]" |
    Out-File -Encoding utf8 docs/lab2/performance/coordination-enabled-logs.txt
```

Both benchmarks modify runtime inventory and order history.
Reset the runtime databases before repeating either benchmark.

Do not execute unrelated inventory updates or purchases during
the benchmark.

### Analyze measurements

```powershell
node scripts/analyze-performance.mjs
```

### Regenerate performance graphs

Python, pandas and matplotlib are required only for
graph generation.

```powershell
python -m pip install pandas matplotlib
python scripts/plot-performance.py
```

### Measured performance summary

| Operation | Cache disabled (ms) | Cache enabled (ms) |
| --- | ---: | ---: |
| Information query | 8.663 | 1.665 |
| Purchase | 113.755 | 100.080 |
| Repeated lookup | 8.498 | 1.964 |
| Inventory update | 53.175 | 52.738 |
| Post-invalidation lookup | 8.932 | 9.269 |

The measured warm-cache query workload achieved an
80.78% average latency reduction and a 5.202x speedup.

All 1,000 measured warm-cache queries were served without
contacting a catalog replica.

The average combined cache coordination duration was
3.366 ms with caching enabled.

These results were obtained from one benchmark run per
configuration on a single physical host using Docker
containers.

Detailed measurements, analysis and graphs are available
in `docs/lab2/performance/`.


## Documentation

- `docs/catalog-api.md`: catalog API documentation and validation results.
- The `docs` directory is also intended for the design report and demonstration output.
- `docs/lab2/catalog-replication-results.txt`: catalog
  replication and concurrency test results.
- `docs/lab2/catalog-replication-logs.txt`: supporting
  catalog service logs.

- `docs/lab2/order-replication-results.txt`: order replication,
  concurrent purchase, unique order ID, and failure handling tests.
- `docs/lab2/order-replication-logs.txt`: supporting order service logs.

- `docs/lab2/load-balancing-results.txt`: sequential
  and concurrent round-robin load balancing tests.
- `docs/lab2/load-balancing-logs.txt`: supporting
  frontend routing logs.
- `docs/lab2/cache-results.txt`: in-memory caching,
  cache hit/miss, concurrent lookup, and configuration tests.
- `docs/lab2/cache-enabled-logs.txt`: frontend logs
  with caching enabled.
- `docs/lab2/cache-disabled-logs.txt`: frontend logs
  with caching disabled.
- `docs/lab2/cache-consistency-results.txt`: server-push
  invalidation, concurrent read/write and consistency tests.
- `docs/lab2/cache-consistency-logs.txt`: supporting
  service logs for cache consistency experiments.
- `docs/lab2/cache-consistency-failure-logs.txt`: supporting
  logs for invalidation failure handling.
- `docs/lab2/cache-coordination-timings.txt`: preliminary
  invalidation and completion latency measurements.
- `scripts/test-cache-consistency.mjs`: deterministic
  cache consistency unit tests.
- `scripts/test-integration.mjs`: automated end-to-end
  integration tests.
- `docs/lab2/cache-consistency-unit-tests.txt`: cache
  unit test output.
- `docs/lab2/integration-results.txt`: automated
  integration test results.
- `docs/lab2/integration-logs.txt`: timestamped
  service output from integration experiments.
- `scripts/benchmark.mjs`: reproducible performance benchmarks.
- `scripts/analyze-performance.mjs`: statistical analysis
  of measured response times and coordination overhead.
- `scripts/plot-performance.py`: performance graph generation.
- `docs/lab2/performance/`: raw measurements, statistical
  summaries, database verification, performance interpretation
  and graphs.
