const MAX_FOLDER_LIST_ENTRIES = 1000;

type StorageListClient = {
  from(bucketId: string): {
    list(folder: string, options: {
      limit: number;
      offset: number;
      sortBy: { column: string; order: "asc" | "desc" };
    }): Promise<{ data: Array<{ name?: unknown; id?: unknown }> | null; error: unknown | null }>;
  };
};

/**
 * Uses Storage's own SELECT/RLS policy to authorize exact Q4 object paths.
 * A list result exposes only filenames/metadata; it does not mint signed URLs.
 */
export async function getRlsAuthorizedQ4Paths(
  storage: StorageListClient,
  bucketId: string,
  q4Paths: string[]
): Promise<Set<string>> {
  const filesByFolder = new Map<string, Set<string>>();

  for (const path of new Set(q4Paths)) {
    const separator = path.lastIndexOf("/");
    if (separator <= 0 || separator === path.length - 1) continue;

    const folder = path.slice(0, separator);
    const fileName = path.slice(separator + 1);
    const names = filesByFolder.get(folder) || new Set<string>();
    names.add(fileName);
    filesByFolder.set(folder, names);
  }

  const folderResults = await Promise.all(
    [...filesByFolder.entries()].map(async ([folder, requestedNames]) => {
      const { data, error } = await storage.from(bucketId).list(folder, {
        limit: MAX_FOLDER_LIST_ENTRIES,
        offset: 0,
        sortBy: { column: "name", order: "asc" }
      });
      if (error) throw error;

      const authorized = new Set<string>();
      for (const item of data || []) {
        // Storage list results include both files and virtual folder entries.
        // A non-null file ID distinguishes a real object from a folder.
        if (
          typeof item?.id === "string" &&
          item.id.length > 0 &&
          typeof item.name === "string" &&
          requestedNames.has(item.name)
        ) {
          authorized.add(folder + "/" + item.name);
        }
      }
      return authorized;
    })
  );

  const result = new Set<string>();
  for (const folderResult of folderResults) {
    for (const path of folderResult) result.add(path);
  }
  return result;
}
