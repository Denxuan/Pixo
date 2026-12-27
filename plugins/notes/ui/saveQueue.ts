// A navigation flush waits behind any autosave and rechecks the live draft.
// A stale completion must never replace a newer draft or another document.
export function createSaveQueue<T extends { id: number; body: string }>(
  read: () => { note: T | null; draft: string },
  write: (body: string, id: number) => Promise<T>,
  commit: (saved: T) => void,
  normalize: (body: string) => string,
) {
  let tail = Promise.resolve();
  return () => {
    const id = read().note?.id;
    const task = tail.then(async () => {
      const { note, draft } = read();
      if (note?.id !== id) return false;
      if (!note || normalize(note.body) === normalize(draft)) return true;
      const saved = await write(normalize(draft), note.id);
      if (read().note?.id !== id) return false;
      commit(saved);
      return normalize(read().draft) === normalize(draft);
    });
    // The caller handles write errors. A failed operation must not block retries.
    tail = task.then(() => undefined, () => undefined);
    return task;
  };
}
