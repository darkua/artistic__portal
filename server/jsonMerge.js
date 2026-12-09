// Structural three-way merge for the portfolio JSON, used when Publish has to combine the editor's
// changes with changes pushed to GitHub in the meantime. It works field by field, so edits to
// different fields never conflict (unlike a line-based merge). When both sides changed the same
// field differently, the editor's version (ours) wins: the editor is the owner of the content.

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function equal(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && equal(a[k], b[k]));
}

/** Count of fields where both sides changed differently and ours was kept. */
export function mergeJson(base, ours, theirs, conflicts = { count: 0 }) {
  if (equal(ours, theirs)) return ours;
  if (equal(base, ours)) return theirs;
  if (equal(base, theirs)) return ours;

  if (isObject(ours) && isObject(theirs)) {
    const b = isObject(base) ? base : {};
    const out = {};
    const keys = [...Object.keys(ours), ...Object.keys(theirs).filter((k) => !(k in ours))];
    for (const k of keys) {
      const inOurs = k in ours;
      const inTheirs = k in theirs;
      const inBase = k in b;
      if (inOurs && inTheirs) {
        out[k] = mergeJson(b[k], ours[k], theirs[k], conflicts);
      } else if (inOurs) {
        // Theirs deleted it: keep the deletion unless we changed it.
        if (!(inBase && equal(b[k], ours[k]))) out[k] = ours[k];
      } else if (inTheirs) {
        // We deleted it: keep the deletion unless they changed it.
        if (!(inBase && equal(b[k], theirs[k]))) out[k] = theirs[k];
      }
    }
    return out;
  }

  // Arrays of the same length on all sides (e.g. edited captions in a gallery): merge item by item.
  // Different lengths means items were added, removed or reordered: keep ours whole.
  if (Array.isArray(ours) && Array.isArray(theirs) && Array.isArray(base) &&
      ours.length === theirs.length && ours.length === base.length) {
    return ours.map((item, i) => mergeJson(base[i], item, theirs[i], conflicts));
  }

  conflicts.count += 1;
  return ours;
}

/** isomorphic-git merge driver: structural merge for JSON files, conflict for anything else. */
export function contentMergeDriver({ contents, path }) {
  const [baseText, ourText, theirText] = contents;
  if (path.endsWith('.json')) {
    try {
      const conflicts = { count: 0 };
      const merged = mergeJson(
        baseText ? JSON.parse(baseText) : {},
        JSON.parse(ourText),
        JSON.parse(theirText),
        conflicts
      );
      if (conflicts.count) {
        console.warn(`⚠️ ${path}: ${conflicts.count} field(s) changed on both sides; kept the editor's version.`);
      }
      return { cleanMerge: true, mergedText: JSON.stringify(merged, null, 2) };
    } catch (error) {
      console.warn(`JSON merge failed for ${path}:`, error.message);
    }
  }
  return { cleanMerge: false, mergedText: ourText };
}
