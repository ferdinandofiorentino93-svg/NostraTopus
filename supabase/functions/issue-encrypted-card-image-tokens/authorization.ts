/**
 * Resolve private Q4 image access using the caller's Storage RLS permissions.
 *
 * createSignedUrls checks each exact object path under the caller's JWT and
 * returns a signed URL only for paths allowed by Storage RLS. The URLs are
 * used only as authorization proofs and are never returned to the browser.
 *
 * Exact-path checks avoid listing every object in each parent folder, which
 * becomes expensive for large card-art directories.
 */
export async function getRlsAuthorizedQ4Paths(
  storage: any,
  bucket: string,
  requestedPaths: string[]
): Promise<Set<string>> {
  if (!Array.isArray(requestedPaths) || requestedPaths.length === 0) {
    return new Set();
  }

  const acceptedPaths = new Set<string>();
  for (const rawPath of requestedPaths) {
    if (typeof rawPath !== "string" || rawPath.length === 0 || rawPath.length > 512) continue;
    if (!rawPath.startsWith("game-q4/") || rawPath.startsWith("/") ||
        rawPath.includes("?") || rawPath.includes("#") ||
        rawPath.includes(String.fromCharCode(92))) continue;

    const segments = rawPath.split("/");
    if (segments.length < 3 || segments.some((segment) =>
      !segment || segment === "." || segment === ".."
    )) continue;

    const fileName = segments[segments.length - 1];
    if (!/^[A-Za-z0-9._-]+$/.test(fileName)) continue;
    acceptedPaths.add(rawPath);
  }

  const paths = [...acceptedPaths];
  if (paths.length === 0) return new Set();

  const { data, error } = await storage.from(bucket).createSignedUrls(paths, 60);
  if (error) throw error;

  const authorized = new Set<string>();
  (Array.isArray(data) ? data : []).forEach((item: any, index: number) => {
    const path = item?.path || paths[index];
    if (
      typeof path === "string" &&
      acceptedPaths.has(path) &&
      typeof item?.signedUrl === "string" &&
      item.signedUrl.length > 0 &&
      !item?.error
    ) {
      authorized.add(path);
    }
  });

  return authorized;
}
