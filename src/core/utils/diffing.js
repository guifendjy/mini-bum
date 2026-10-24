/**
 * Internal LCS reconciliation over keyed entries, not DOM wrappers.
 *
 * identityKey: caller-supplied string or finite number identifying an item.
 * occurrence: zero-based position among items with the same identityKey.
 * entryKey: collision-safe encoding of identityKey's type, value and occurrence.
 * Unique identity keys survive reordering. Duplicate keys match by occurrence,
 * not object identity; removing the first duplicate reuses its entry for the next.
 * No random IDs, object registry, cloning, or implicit state preservation occurs.
 * Callers retain nextEntries as their next previousEntries after reconciliation.
 * Adoption uses createEntries too, so seeded and subsequently diffed keys agree.
 * @internal
 */
export default class LCSDiffEngine {
  createEntries(items, getKey) {
    const occurrences = new Map();
    return items.map((item, index) => {
      const identityKey = getKey(item, index);
      if (typeof identityKey !== "string" &&
          !(typeof identityKey === "number" && Number.isFinite(identityKey))) {
        throw new TypeError("Item keys must be strings or finite numbers.");
      }
      const occurrence = occurrences.get(identityKey) || 0;
      occurrences.set(identityKey, occurrence + 1);
      const entryKey = JSON.stringify([typeof identityKey, identityKey, occurrence]);
      return { identityKey, occurrence, entryKey, item, index };
    });
  }

  #LCSKeys(oldArr, newArr) {
    const n = oldArr.length,
      m = newArr.length;
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));

    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        if (oldArr[i - 1].entryKey === newArr[j - 1].entryKey) {
          dp[i][j] = dp[i - 1][j - 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
    }

    const seq = [];
    let i = n,
      j = m;
    while (i > 0 && j > 0) {
      if (oldArr[i - 1].entryKey === newArr[j - 1].entryKey) {
        seq.unshift(oldArr[i - 1].entryKey);
        i--;
        j--;
      } else if (dp[i - 1][j] > dp[i][j - 1]) {
        i--;
      } else {
        j--;
      }
    }

    return seq;
  }

  /** Compare explicit snapshots; this engine retains no hidden previous state. */
  diff(previousEntries, nextEntries) {
    // Limit LCS computation to the changed middle.
    let start = 0;
    let oldEnd = previousEntries.length - 1;
    let newEnd = nextEntries.length - 1;

    while (
      start <= oldEnd &&
      start <= newEnd &&
      previousEntries[start].entryKey === nextEntries[start].entryKey
    ) {
      start++;
    }
    while (
      oldEnd >= start &&
      newEnd >= start &&
      previousEntries[oldEnd].entryKey === nextEntries[newEnd].entryKey
    ) {
      oldEnd--;
      newEnd--;
    }

    const dirtyOld = previousEntries.slice(start, oldEnd + 1);
    const dirtyNew = nextEntries.slice(start, newEnd + 1);

    const middleLcsKeys =
      dirtyOld.length > 0 && dirtyNew.length > 0
        ? this.#LCSKeys(dirtyOld, dirtyNew)
        : [];

    const lcsKeys = [
      ...previousEntries.slice(0, start).map((entry) => entry.entryKey),
      ...middleLcsKeys,
      ...previousEntries.slice(oldEnd + 1).map((entry) => entry.entryKey),
    ];

    // Describe reconciliation using entry keys, never DOM nodes.
    const instructionMap = new Map();
    const oldKeyMap = new Map(
      previousEntries.map((entry, index) => [entry.entryKey, { item: entry.item, index }]),
    );
    const newKeys = new Set(nextEntries.map((entry) => entry.entryKey));

    // Removals
    for (const entry of previousEntries) {
      if (!newKeys.has(entry.entryKey)) instructionMap.set(entry.entryKey, { type: "remove" });
    }

    // Add / Keep / Move
    let lcsPtr = 0;
    for (const entry of nextEntries) {
      const key = entry.entryKey;
      const oldEntry = oldKeyMap.get(key);

      if (!oldEntry) {
        instructionMap.set(key, { type: "add", value: entry });
      } else {
        const isLCS = key === lcsKeys[lcsPtr];
        const isPatched = oldEntry.item !== entry.item || oldEntry.index !== entry.index;

        if (isLCS) {
          instructionMap.set(key, { type: "keep", patch: isPatched });
          lcsPtr++;
        } else {
          instructionMap.set(key, { type: "move", patch: isPatched });
        }
      }
    }

    return { changes: instructionMap, nextEntries };
  }
}
