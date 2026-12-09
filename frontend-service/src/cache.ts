// The information returned by a catalog lookup.
export interface CachedBook {
  id: number;
  title: string;
  topic: string;
  quantity: number;
  price: number;
}

export class BookCache {

  // Book ID is the key, and book information is the value.
  private readonly entries =
    new Map<number, CachedBook>();

  private hits = 0;
  private misses = 0;

  constructor(
    public readonly enabled: boolean
  ) {}

  // Retrieve a cached book if it exists.
  get(id: number): CachedBook | undefined {

    if (!this.enabled) {
      return undefined;
    }

    const book = this.entries.get(id);

    if (book !== undefined) {

      this.hits++;

      return book;
    }

    this.misses++;

    return undefined;
  }

  // Store a successful catalog lookup.
  set(id: number, book: CachedBook): void {

    if (!this.enabled) {
      return;
    }

    this.entries.set(id, book);
  }

  // Remove a specific book from the cache.
  invalidate(id: number): boolean {

    return this.entries.delete(id);
  }

  // Return cache statistics for testing and evaluation.
  getStats() {

    const total = this.hits + this.misses;

    return {

      enabled: this.enabled,

      size: this.entries.size,

      hits: this.hits,

      misses: this.misses,

      hitRate:
        total === 0
          ? 0
          : (this.hits / total) * 100,

      cachedBookIds:
        Array.from(this.entries.keys())
    };
  }
}