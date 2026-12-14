// A short page can be a provider-side limit. Only an empty page proves
// exhaustion. Using stable IDs avoids offset skips when a note is deleted.
export const NOTE_READ_PAGE_SIZE = 200;
export async function readNotePages<T extends { id: number }>(
  page: (after: number | null) => PromiseLike<{ data: T[] | null; error: unknown }>,
  current: () => boolean,
) {
  const data: T[] = [];
  let cursor: number | null = null;
  try {
    while (current()) {
      const result = await page(cursor);
      if (!current()) break;
      if (result.error) return { data, error: result.error };
      if (!result.data) throw new Error("note_page_missing");
      if (!result.data.length) return { data, error: null };
      let last: number = cursor ?? -1;
      for (const { id } of result.data) {
        if (!Number.isSafeInteger(id) || id <= last) throw new Error("note_page_order");
        last = id;
      }
      data.push(...result.data);
      cursor = last;
    }
  } catch (error) {
    if (current()) return { data, error };
  }
  return { data: [], error: new Error("note_read_cancelled") };
}
