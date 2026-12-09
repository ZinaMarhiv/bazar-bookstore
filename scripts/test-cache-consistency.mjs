import assert from "node:assert/strict";

import cacheModule from "../frontend-service/dist/cache.js";

const { BookCache } = cacheModule;

let passed = 0;

function test(name, operation) {

  try {

    operation();

    passed++;

    console.log(`[PASS] ${name}`);

  } catch (error) {

    console.error(`[FAIL] ${name}`);

    throw error;
  }
}

const book = {

  id: 5,
  title: "How to finish Project 3 on time",
  topic: "distributed systems",
  quantity: 10,
  price: 45
};

test("Cache stores and retrieves book information", () => {

  const cache = new BookCache(true);

  cache.set(5, book);

  assert.deepEqual(cache.get(5), book);
});

test("Invalidation removes cached information", () => {

  const cache = new BookCache(true);

  cache.set(5, book);

  assert.equal(
    cache.beginWrite(5, "write-1"),
    true
  );

  assert.equal(cache.get(5), undefined);

  assert.equal(cache.getStats().size, 0);

  assert.equal(cache.getStats().evictions, 1);
});

test("Book remains blocked during a write", () => {

  const cache = new BookCache(true);

  cache.beginWrite(5, "write-1");

  assert.equal(cache.isWriting(5), true);

  cache.set(5, book);

  assert.equal(cache.getStats().size, 0);
});

test("Unrelated cached books remain available", () => {

  const cache = new BookCache(true);

  const otherBook = {
    ...book,
    id: 6
  };

  cache.set(5, book);
  cache.set(6, otherBook);

  cache.beginWrite(5, "write-1");

  assert.equal(cache.isWriting(6), false);

  assert.deepEqual(
    cache.get(6),
    otherBook
  );
});

test("Incorrect write identifier cannot complete an update", () => {

  const cache = new BookCache(true);

  cache.beginWrite(5, "write-1");

  assert.equal(
    cache.endWrite(5, "wrong-write"),
    false
  );

  assert.equal(cache.isWriting(5), true);
});

test("Overlapping write identifiers are rejected", () => {

  const cache = new BookCache(true);

  assert.equal(
    cache.beginWrite(5, "write-1"),
    true
  );

  assert.equal(
    cache.beginWrite(5, "write-2"),
    false
  );
});

test("Repeated invalidation with same write ID is safe", () => {

  const cache = new BookCache(true);

  cache.beginWrite(5, "write-1");
  cache.beginWrite(5, "write-1");

  assert.equal(
    cache.getStats().invalidations,
    1
  );
});

test("Matching completion releases the book", () => {

  const cache = new BookCache(true);

  cache.beginWrite(5, "write-1");

  assert.equal(
    cache.endWrite(5, "write-1"),
    true
  );

  assert.equal(cache.isWriting(5), false);

  assert.equal(
    cache.getStats().pendingWriteIds.length,
    0
  );
});

test("In-flight lookup becomes invalid during a write", () => {

  const cache = new BookCache(true);

  const oldGeneration =
    cache.getGeneration(5);

  cache.beginWrite(5, "write-1");

  assert.equal(
    cache.isCurrent(5, oldGeneration),
    false
  );
});

test("Old response remains invalid after write completion", () => {

  const cache = new BookCache(true);

  const oldGeneration =
    cache.getGeneration(5);

  cache.beginWrite(5, "write-1");
  cache.endWrite(5, "write-1");

  assert.equal(cache.isWriting(5), false);

  assert.equal(
    cache.isCurrent(5, oldGeneration),
    false
  );

  assert.equal(cache.getStats().size, 0);
});

test("Fresh lookup after completion is accepted", () => {

  const cache = new BookCache(true);

  cache.beginWrite(5, "write-1");
  cache.endWrite(5, "write-1");

  const newGeneration =
    cache.getGeneration(5);

  assert.equal(
    cache.isCurrent(5, newGeneration),
    true
  );

  const updatedBook = {

    ...book,

    quantity: 9
  };

  cache.set(5, updatedBook);

  assert.equal(cache.get(5).quantity, 9);
});

test("Consistency protection works with caching disabled", () => {

  const cache = new BookCache(false);

  cache.set(5, book);

  assert.equal(cache.getStats().size, 0);

  const oldGeneration =
    cache.getGeneration(5);

  cache.beginWrite(5, "write-1");

  assert.equal(cache.isWriting(5), true);

  cache.endWrite(5, "write-1");

  assert.equal(
    cache.isCurrent(5, oldGeneration),
    false
  );

  assert.equal(cache.getStats().size, 0);
});

console.log("");
console.log(`Total tests passed: ${passed}/12`);
console.log("CACHE CONSISTENCY UNIT TESTS PASSED");