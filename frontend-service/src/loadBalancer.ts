// Select backend replicas using a per-request
// round-robin load balancing algorithm.

export class RoundRobinLoadBalancer {

  private currentIndex = 0;

  private readonly replicas: string[];

  constructor(replicas: string[]) {

    if (replicas.length === 0) {
      throw new Error(
        "At least one backend replica must be configured"
      );
    }

    this.replicas = [...replicas];
  }

  // Select the next replica and advance the counter.
  next(): string {

    const replica = this.replicas[this.currentIndex];

    this.currentIndex =
      (this.currentIndex + 1) % this.replicas.length;

    return replica;
  }
}

// Convert comma-separated environment configuration
// into a list of backend replica URLs.
export function parseReplicaUrls(
  configuredUrls: string | undefined,
  defaultUrl: string
): string[] {

  const replicas = (configuredUrls || defaultUrl)
    .split(",")
    .map((url) => url.trim().replace(/\/+$/, ""))
    .filter((url) => url.length > 0);

  if (replicas.length === 0) {
    throw new Error(
      "No valid backend replica URLs configured"
    );
  }

  return replicas;
}