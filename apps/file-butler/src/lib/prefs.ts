/* Per-viewer conveniences only (theme, rail state, view mode). Never data that must persist:
 * that lives in SQLite through the Rust core. Storage can be unavailable, so every access is guarded. */
export function readPref<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(`fb.${key}`);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}
export function writePref(key: string, value: unknown) {
  try {
    localStorage.setItem(`fb.${key}`, JSON.stringify(value));
  } catch {
    /* storage unavailable: preference simply isn't remembered */
  }
}
