/** Put text on the clipboard. A page inside another window can be refused that; the older way needs only the press. */
export async function copyText(text: string) {
  try { return await navigator.clipboard.writeText(text); } catch { /* refused */ }
  const box = Object.assign(document.createElement('textarea'), { value: text, readOnly: true });
  box.style.cssText = 'position:fixed;top:0;opacity:0';
  const had = document.activeElement as HTMLElement | null;
  document.body.append(box);
  box.select();
  const copied = document.execCommand('copy');
  box.remove();
  had?.focus();
  if (!copied) throw "Couldn't copy.";
}
