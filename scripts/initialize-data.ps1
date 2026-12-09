param(
    [switch]$Reset
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot

# Original database files used to initialize each replica.
$CatalogSource = Join-Path $Root "catalog-service/data/catalog.json"
$OrderSource = Join-Path $Root "order-service/data/orders.json"

$Replicas = @(
    @{
        Name = "catalog-1"
        Source = $CatalogSource
        File = "catalog.json"
    },
    @{
        Name = "catalog-2"
        Source = $CatalogSource
        File = "catalog.json"
    },
    @{
        Name = "order-1"
        Source = $OrderSource
        File = "orders.json"
    },
    @{
        Name = "order-2"
        Source = $OrderSource
        File = "orders.json"
    }
)

foreach ($Replica in $Replicas) {

    $Directory = Join-Path $Root "replica-data/$($Replica.Name)"

    New-Item `
        -ItemType Directory `
        -Force `
        -Path $Directory | Out-Null

    $Destination = Join-Path $Directory $Replica.File

    # Preserve existing runtime data unless reset is requested.
    if ($Reset -or -not (Test-Path $Destination)) {

        Copy-Item `
            -Path $Replica.Source `
            -Destination $Destination `
            -Force

        Write-Host "Initialized $($Replica.Name)"

    } else {

        Write-Host "Preserved existing data for $($Replica.Name)"

    }
}

Write-Host "Replica data initialization complete."