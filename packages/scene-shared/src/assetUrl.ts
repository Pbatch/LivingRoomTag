/**
 * Resolves a root-relative public asset path (e.g. "/models/sofa.glb") against Vite's
 * `BASE_URL`, so assets load both on localhost and under a subpath such as GitHub Pages
 * (`https://<user>.github.io/<repo>/`). Absolute URLs, protocol-relative URLs, data/blob
 * URLs and already-relative paths are returned unchanged.
 */
export function assetUrl(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//')) return path;
  const base = import.meta.env.BASE_URL;
  return `${base.endsWith('/') ? base : `${base}/`}${path.slice(1)}`;
}

/** Recursively rewrites every root-relative string in a JSON value with `assetUrl`. */
export function resolveAssetUrls<T>(value: T): T {
  if (typeof value === 'string') return assetUrl(value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => resolveAssetUrls(v)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, resolveAssetUrls(v)]),
    ) as T;
  }
  return value;
}
