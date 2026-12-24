declare const __ASSET_HASHES__: Record<string, string>;

/**
 * URL of a file served from R2 (sfx, voice, models), with its content hash as ?v= in builds, so a
 * changed file is never read from a stale cache. path: '/sfx/x.mp3'. In dev there are no hashes.
 */
export function assetUrl(path: string) {
  const h = __ASSET_HASHES__[path.replace(/^\//, "")];
  return h ? `${path}?v=${h}` : path;
}
