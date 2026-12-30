// Where art files come from: in development they are fetched from assets/; the single-file build
// (tools/build.mjs) inlines them as data: URLs in window.__HIMAL_ASSETS so trek-nepal.html works offline.
export const assetURL = (path) => (globalThis.__HIMAL_ASSETS && globalThis.__HIMAL_ASSETS[path]) || path;
export async function fetchAsset(path) {
  const r = await fetch(assetURL(path));
  if (!r.ok) throw new Error(`asset ${path}: ${r.status}`);
  return r;
}
