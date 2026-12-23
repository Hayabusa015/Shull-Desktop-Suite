/* `sys`: the few things Content Factory needs from the computer, over the Claude desktop app's
 * `desktop` API (files and commands need "full-access"). The logic modules take `sys`, so tests can
 * hand them a fake. */
export function makeSys(desktop, { platform, home }) {
  const sep = platform === 'win32' ? '\\' : '/';
  const fs = desktop.fs;
  return {
    platform,
    home,
    sep,
    join: (...parts) => parts.filter(Boolean).join(sep).replace(sep === '\\' ? /\\{2,}/g : /\/{2,}/g, sep),
    dirname: (p) => p.slice(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))) || p,
    exists: (p) => fs.exists(p),
    readText: (p) => fs.readFile(p, 'utf8'),
    readBase64: (p) => fs.readFile(p, 'base64'),
    writeText: (p, text) => fs.writeFile(p, text, 'utf8'),
    writeBytes: (p, bytes) => fs.writeFile(p, bytes),
    rename: (a, b) => fs.rename(a, b),
    copy: (a, b) => fs.copyFile(a, b),
    remove: (p) => fs.rm(p, { force: true }),
    tmpdir: () => desktop.os.tmpdir(),
    readdir: async (p) => (await fs.readdir(p)).map((e) => e.name),
    mkdir: (p) => fs.mkdir(p, { recursive: true }),
    exec: (cmd, opts = {}) => desktop.childProcess.exec(cmd, opts),
    open: (p) => desktop.shell.openPath(p),
    reveal: (p) => desktop.shell.showItemInFolder(p),
  };
}

/** An importable URL for module source: a blob: URL, or a data: URL where blobs can't be imported. */
export function urlMaker() {
  let kind = 'blob';
  const made = [];
  const toUrl = (code) => {
    if (kind === 'blob') {
      const u = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      made.push(u);
      return u;
    }
    return `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`;
  };
  return {
    toUrl,
    get kind() { return kind; },
    useData() { kind = 'data'; },
    release() { made.splice(0).forEach((u) => URL.revokeObjectURL(u)); },
  };
}
