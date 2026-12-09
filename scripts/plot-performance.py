"""Generate the six performance figures from the measured CSV files.

Usage from repository root:
    python scripts/plot-performance.py
Optional:
    python scripts/plot-performance.py --data-dir docs/lab2/performance

Requires pandas and matplotlib.
"""
import argparse
from pathlib import Path
import pandas as pd
import numpy as np
import matplotlib.pyplot as plt

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data-dir", type=Path,
        default=Path(__file__).resolve().parent.parent / "docs/lab2/performance")
    args = parser.parse_args()
    folder = args.data_dir
    summary = pd.read_csv(folder / "summary.csv")
    coordination = pd.read_csv(folder / "coordination-summary.csv")
    raw = pd.concat([pd.read_csv(folder / f"raw-{m}.csv")
                     for m in ("disabled", "enabled")], ignore_index=True)

    def finish(fig, name):
        fig.tight_layout()
        fig.savefig(folder / name, dpi=240, bbox_inches="tight")
        plt.close(fig)

    def bars(ax, labels, values, digits=3):
        rects = ax.bar(labels, values, width=.55)
        ax.bar_label(rects, fmt=f"%.{digits}f", padding=4)
        ax.set_ylim(0, max(values) * 1.23)
        ax.set_axisbelow(True)
        ax.grid(axis="y", alpha=.25)

    def value(mode, experiment, metric="average"):
        return float(summary.loc[(summary["mode"] == mode) &
                         (summary.experiment == experiment), metric].iloc[0])

    for experiment, title, count, filename in [
        ("query", "Information lookup latency", 1000, "query-latency.png"),
        ("purchase", "Successful purchase latency", 100, "purchase-latency.png")
    ]:
        fig, ax = plt.subplots(figsize=(7, 4.5))
        metrics = ["average", "median", "p95"]
        x = np.arange(len(metrics))
        for i, mode in enumerate(("disabled", "enabled")):
            vals = [value(mode, experiment, m) for m in metrics]
            rects = ax.bar(x + (i - .5)*.34, vals, .34, label=f"Cache {mode}")
            ax.bar_label(rects, fmt="%.2f", padding=3, fontsize=9)
        ax.set_xticks(x, ["Mean", "Median", "P95"])
        ax.set_ylim(0, max(value(m, experiment, "p95") for m in ("disabled","enabled"))*1.25)
        ax.set_ylabel("Response time (ms)")
        ax.set_title(f"{title}\n{count:,} sequential measured requests per configuration")
        ax.legend()
        ax.set_axisbelow(True)
        ax.grid(axis="y", alpha=.25)
        finish(fig, filename)

    fig, ax = plt.subplots(figsize=(8, 4.8))
    bars(ax, ["Warm HIT", "Repeated\nBYPASS", "Post-update\nBYPASS", "Post-invalidation\nMISS"],
         [value("enabled","repeated_lookup"), value("disabled","repeated_lookup"),
          value("disabled","post_invalidation_lookup"), value("enabled","post_invalidation_lookup")])
    ax.set_ylabel("Mean response time (ms)")
    ax.set_title("Lookup latency around inventory updates\n50 measurements per condition")
    finish(fig, "cache-lookup-latency.png")

    fig, ax = plt.subplots(figsize=(7.5, 4.8))
    x = np.arange(3)
    for i, mode in enumerate(("disabled","enabled")):
        row = coordination[coordination["mode"] == mode].iloc[0]
        vals = [row.invalidationMs, row.completionMs, row.combinedMs]
        rects = ax.bar(x + (i-.5)*.34, vals, .34, label=f"Cache {mode}")
        ax.bar_label(rects, fmt="%.3f", padding=3, fontsize=9)
    ax.set_xticks(x, ["Invalidation", "Completion", "Combined"])
    ax.set_ylim(0, coordination.combinedMs.max()*1.3)
    ax.set_ylabel("Mean catalog-side duration (ms)")
    ax.set_title("Cache coordination overhead\n100 measured purchases per configuration")
    ax.legend()
    ax.set_axisbelow(True)
    ax.grid(axis="y", alpha=.25)
    finish(fig, "coordination-overhead.png")

    fig, ax = plt.subplots(figsize=(7.5, 4.8))
    for mode in ("disabled","enabled"):
        a = np.sort(raw.loc[(raw["mode"] == mode) &
                            (raw.experiment == "query"), "durationMs"].to_numpy())
        ax.step(a, np.arange(1,len(a)+1)/len(a)*100, where="post", label=f"Cache {mode}")
    ax.set_xlabel("Response time (ms)")
    ax.set_ylabel("Queries completed within time (%)")
    ax.set_title("Information lookup latency distribution\nEmpirical cumulative distribution, 1,000 queries per mode")
    ax.set_ylim(0, 102)
    ax.set_xlim(left=0)
    ax.legend(loc="lower right")
    ax.grid(alpha=.25)
    finish(fig, "latency-distribution.png")

    fig, ax = plt.subplots(figsize=(7, 4.5))
    bars(ax, ["Cache disabled", "Cache enabled"],
         [value("disabled","query","backendRequests"),value("enabled","query","backendRequests")], 0)
    ax.set_ylabel("Requests forwarded to catalog")
    ax.set_title("Backend requests for 1,000 measured warm-workload queries")
    finish(fig, "backend-requests.png")
    print("Generated six performance graphs in", folder)

if __name__ == "__main__":
    main()
