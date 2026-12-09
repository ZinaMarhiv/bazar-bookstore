# Bazar.com - Distributed Bookstore

Distributed Operating Systems lab project built by a two-person team.

## Stack

- Node.js, Express, and TypeScript
- JSON files for persistent storage
- Docker Compose
- HTTP REST APIs with JSON responses

## Services

| Service | Responsibility | Container port |
| --- | --- | --- |
| frontend-service | Public API gateway | 3000 |
| catalog-service | Book catalog and inventory | 3001 |
| order-service | Purchase processing and order history | 3002 |

The frontend forwards search and information requests to the catalog,
and purchase requests to the order service. The order service requests
inventory updates from the catalog.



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

Caching is currently disabled by default until
server-push cache invalidation is implemented.

When caching is enabled, use read-only workloads
until the cache consistency mechanism is completed.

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