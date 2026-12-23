/** `run`, never twice at the same time: asked for while it's busy, it goes once more when it's done, however often it was
 * asked. For what looks through a whole library, which a stack of filed documents asks for again and again. */
export function oneAtATime(run: () => Promise<unknown>): () => void {
  let busy = false, again = false;
  const go = () => {
    if (busy) { again = true; return; }
    busy = true;
    void run().catch(() => {}).then(() => {
      busy = false;
      if (again) { again = false; go(); }
    });
  };
  return go;
}
