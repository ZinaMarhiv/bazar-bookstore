// The information returned by a catalog lookup.
export interface CachedBook {
  id: number;
  title: string;
  topic: string;
  quantity: number;
  price: number;
}

export class BookCache {

  private readonly entries =
    new Map<number, CachedBook>();

  // Books whose database updates are in progress.
  private readonly pendingWrites =
    new Map<number, string>();

  // Detect lookup responses that overlap invalidations.
  private readonly generations =
    new Map<number, number>();

  private hits = 0;
  private misses = 0;
  private invalidations = 0;
  private evictions = 0;
  private blockedLookups = 0;
  private discardedResponses = 0;

  constructor(
    public readonly enabled: boolean
  ) {}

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

  set(id: number, book: CachedBook): void {

    if (
      !this.enabled ||
      this.isWriting(id)
    ) {
      return;
    }

    this.entries.set(id, book);
  }

  invalidate(id: number): boolean {

    return this.entries.delete(id);
  }

  // Return the current generation of a book.
  getGeneration(id: number): number {

    return this.generations.get(id) ?? 0;
  }

  isWriting(id: number): boolean {

    return this.pendingWrites.has(id);
  }

  // Called before either catalog database is modified.
  beginWrite(
    id: number,
    writeId: string
  ): boolean {

    const existing =
      this.pendingWrites.get(id);

    // Repeated delivery of the same invalidation is safe.
    if (existing === writeId) {
      return true;
    }

    // Reject overlapping write notifications.
    if (existing !== undefined) {
      return false;
    }

    this.pendingWrites.set(id, writeId);

    this.generations.set(
      id,
      this.getGeneration(id) + 1
    );

    this.invalidations++;

    if (this.invalidate(id)) {
      this.evictions++;
    }

    return true;
  }

  // Called only after both databases have been updated.
  endWrite(
    id: number,
    writeId: string
  ): boolean {

    if (
      this.pendingWrites.get(id) !== writeId
    ) {
      return false;
    }

    this.invalidate(id);

    this.pendingWrites.delete(id);

    this.generations.set(
      id,
      this.getGeneration(id) + 1
    );

    return true;
  }

  // A backend response is safe only if no invalidation
  // occurred while the lookup was in progress.
  isCurrent(
    id: number,
    generation: number
  ): boolean {

    return (
      !this.isWriting(id) &&
      this.getGeneration(id) === generation
    );
  }

  recordBlockedLookup(): void {

    this.blockedLookups++;
  }

  recordDiscardedResponse(): void {

    this.discardedResponses++;
  }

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

      invalidations: this.invalidations,

      evictions: this.evictions,

      blockedLookups: this.blockedLookups,

      discardedResponses:
        this.discardedResponses,

      cachedBookIds:
        Array.from(this.entries.keys()),

      pendingWriteIds:
        Array.from(this.pendingWrites.keys())
    };
  }
}