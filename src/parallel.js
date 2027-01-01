/** Runs `task` on every item, with at most `limit` running at once, starting them in order. */
export async function runInParallel(items, limit, task) {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const position = next++;
      await task(items[position], position);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}
