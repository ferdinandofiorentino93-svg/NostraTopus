/**
 * Resolve private Q4 image access using the caller's Storage RLS permissions.
 *
 * The lookup intentionally uses Storage.list rather than a service-role
 * metadata query: results are filtered by the caller's JWT and therefore
 * cannot reveal objects the current account is not allowed to read.
 *
 * Only exact file objects are accepted. Folder entries (id === null),
 * prefix matches, malformed paths and traversal segments fail closed.
 */
export async function getRlsAuthorizedQ4Paths(
  storage: any,
  bucket: string,
  requestedPaths: string[]
): Promise<Set<string>> {
  if (!Array.isArray(requestedPaths) || requestedPaths.length === 0) {
    return new Set();
  }

  const targets = new Map<string, Set<string>>();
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
    const folder = segments.slice(0, -1).join("/");
    if (!/^[A-Za-z0-9._-]+$/.test(fileName)) continue;

    const filenames = targets.get(folder) || new Set<string>();
    filenames.add(fileName);
    targets.set(folder, filenames);
    acceptedPaths.add(rawPath);
  }

  if (acceptedPaths.size === 0) return new Set();

  const authorized = new Set<string>();
  const folders = [...targets.entries()];

  // One bounded Storage listing per parent folder keeps the lookup cheap and
  // avoids a signed-URL request for every individual image.
  const results = await Promise.all(folders.map(async ([folder, names]) => {
    const { data, error } = await storage.from(bucket).list(folder, {
      limit: 1000,
      offset: 0,
      sortBy: { column: "name", order: "asc" }
    });
    if (error) throw error;

    const exactFiles = new Set<string>();
    for (const entry of Array.isArray(data) ? data : []) {
      if (!entry || typeof entry.name !== "string" ||
          typeof entry.id !== "string" || entry.id.length === 0) continue;
      if (names.has(entry.name)) exactFiles.add(entry.name);
    }
    return { folder, exactFiles };
  }));

  for (const { folder, exactFiles } of results) {
    for (const fileName of exactFiles) {
      const fullPath = folder + "/" + fileName;
      if (acceptedPaths.has(fullPath)) authorized.add(fullPath);
    }
  }

  return authorized;
}
