/* The document check: what a finished job's files really hold, whatever type they are. Content Factory writes this
 * Python script into the job folder and runs it when a run says it is done (run/control.mjs), and the creator is
 * asked to run it first. It needs only what WorkWork's own checks already use (PyMuPDF), reads the job's files and
 * WorkWork's brand/tokens.json, and changes nothing.
 *
 * The font rule is WorkWork's (standards/QA_GATE.md §1): the families come from brand/tokens.json, never from here.
 * scripts/audit_fonts.py is WorkWork's own check of it; that one needs pdffonts, which Windows doesn't have.
 *
 * `stop` problems send the job back to the creator once; `look` ones are only shown in Review. */

/** Both dot-named, so File Butler ignores them. */
export const CHECK_SCRIPT = '.document-check.py';
export const CHECK_RESULT = '.document-check.json';
const PASSED = 'Document check passed';

export const SCRIPT = String.raw`"""Content Factory's document check. Run from the WorkWork folder: python .document-check.py"""
import collections, json, os, re, sys, unicodedata, zipfile
import xml.etree.ElementTree as ET

HERE = globals().get("JOB") or os.path.dirname(os.path.abspath(__file__))
sys.path[:] = [p for p in sys.path if os.path.abspath(p or ".") != HERE]

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"
# Handwriting for a letter ShullHand lacks: named in WorkWork's keyHandwriting note, not as a token of its own.
HAND_FALLBACK = "Patrick Hand"
PLACEHOLDER = re.compile(r"\b(?:TODO|TBD|FIXME|XXX+)\b|[Ll]orem ipsum|\{\{|\}\}|\[(?:insert|INSERT|Insert|placeholder|PLACEHOLDER)\b")


def squash(name):
    return re.sub(r"[^a-z0-9]", "", name.lower())


def rules(root):
    with open(os.path.join(root, "brand", "tokens.json"), encoding="utf-8-sig") as f:
        t = json.load(f)["typography"]
    return {
        "page": [t[k]["family"] for k in ("primary", "fallback", "condensed") if k in t],
        "key": [t["keyHandwriting"]["family"], HAND_FALLBACK] if "keyHandwriting" in t else [],
        "math": t.get("mathFallback", {}),
    }


def letter(ch):
    return ch.isascii() and ch.isalnum() or unicodedata.name(ch, "").startswith("LATIN ")


def math_ok(ch, font, r, course):
    m = r["math"]
    if course != "physics" or not m or not squash(font).startswith(squash(m["family"])):
        return False
    return any(int(a, 16) <= ord(ch) <= int(b, 16) for a, b in re.findall(r"U\+([0-9A-F]{4})-([0-9A-F]{4})", m.get("glyphs", "")))


def fonts(chars, r, role, course):
    """chars: Counter of (font, character). Returns (problem level, words) or None."""
    good = [squash(f) for f in r["page"] + (r["key"] if role == "key" else [])]
    total = bad = 0
    faces, odd, unnamed = collections.Counter(), collections.Counter(), 0
    for (font, ch), n in chars.items():
        total += n
        if font.startswith("Type3") or not font:
            unnamed += n
            continue
        if any(squash(font).startswith(g) for g in good) or math_ok(ch, font, r, course):
            continue
        if letter(ch):
            bad += n
            faces[font] += n
        else:
            odd[(ch, font)] += n
    if not total:
        return None
    want = "Trade Gothic Next or " + r["page"][1] if len(r["page"]) > 1 else r["page"][0]
    if bad >= 40 and bad >= total * 0.03:
        names = ", ".join(f for f, _ in faces.most_common(3))
        return "stop", f"{round(100 * bad / total)}% of its text is in {names}, not {want}. Install the fonts in brand/fonts and build it again."
    out = []
    if bad:
        out.append(f"{bad} letter{'s are' if bad != 1 else ' is'} in {', '.join(f for f, _ in faces.most_common(3))}")
    if odd:
        out.append("these symbols fell back to another font: " + ", ".join(f"{c} ({f})" for (c, f), _ in odd.most_common(6)))
    if unnamed > total * 0.03:
        out.append("part of its text is in a font the PDF doesn't name")
    return ("look", "; ".join(out)[0].upper() + "; ".join(out)[1:] + ".") if out else None


def read_pdf(path):
    import pymupdf
    pages, chars, off, blank = [], collections.Counter(), [], []
    with pymupdf.open(path) as pdf:
        for i, page in enumerate(pdf, 1):
            box = page.rect
            spans = [s for b in page.get_text("dict", clip=pymupdf.INFINITE_RECT())["blocks"] for l in b.get("lines", []) for s in l["spans"]]
            for s in spans:
                text = s["text"].strip()
                chars.update((s["font"], c) for c in text if not c.isspace() and unicodedata.category(c)[0] != "C")
                x0, y0, x1, y1 = pymupdf.Rect(s["bbox"]) * page.rotation_matrix
                if s.get("alpha", 255) and any(map(letter, text)) and (min(x0, x1) < box.x0 - 3 or max(x0, x1) > box.x1 + 3 or min(y0, y1) < box.y0 - 6 or max(y0, y1) > box.y1 + 6):
                    off.append((i, text[:40]))
            pages.append(page.get_text())
            if not pages[-1].strip() and not page.get_images() and not page.get_drawings():
                blank.append(i)
    return {"text": "\n".join(pages), "chars": chars, "off": off, "blank": blank}


def tree(z, name):
    root = ET.fromstring(z.read(name))
    for e in root.iter():  # a text box is written twice, once for old versions of Word
        for old in e.findall(MC + "Fallback"):
            e.remove(old)
    return root


def read_docx(path):
    chars, lines = collections.Counter(), []
    with zipfile.ZipFile(path) as z:
        styles = ET.fromstring(z.read("word/styles.xml")) if "word/styles.xml" in z.namelist() else None
        base = {}
        for s in styles.iter(W + "style") if styles is not None else []:
            f = s.find(W + "rPr/" + W + "rFonts")
            if s.get(W + "type") == "paragraph" and s.get(W + "default") == "1" and f is not None:
                base["font"] = f.get(W + "ascii")
        for p in tree(z, "word/document.xml").iter(W + "p"):
            words = []
            for run in p.findall(".//" + W + "r"):
                f = run.find(W + "rPr/" + W + "rFonts")
                font = (f.get(W + "ascii") if f is not None else None) or base.get("font") or ""
                hidden = run.find(W + "rPr/" + W + "vanish") is not None
                for t in run:
                    if t.tag == W + "t" and t.text and not hidden:
                        words.append(t.text)
                        if font:
                            chars.update((font, c) for c in t.text if letter(c))
                    elif t.tag in (W + "tab", W + "br"):
                        words.append(" ")
            lines.append("".join(words))
    return {"text": "\n".join(lines), "chars": chars}


def read_pptx(path):
    chars, lines = collections.Counter(), []
    with zipfile.ZipFile(path) as z:
        for name in sorted(n for n in z.namelist() if re.fullmatch(r"ppt/slides/slide\d+\.xml", n)):
            for p in tree(z, name).iter(A + "p"):
                words = []
                for run in p.findall(A + "r"):
                    t = run.findtext(A + "t") or ""
                    f = run.find(A + "rPr/" + A + "latin")
                    if f is not None and not f.get("typeface", "+").startswith("+"):
                        chars.update((f.get("typeface"), c) for c in t if letter(c))
                    words.append(t)
                lines.append("".join(words))
    return {"text": "\n".join(lines), "chars": chars}


def flat(text):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", text)).casefold()


def missing_words(source, pdf):
    """Words and numbers the Word or PowerPoint file has and its PDF doesn't."""
    have = flat(pdf)
    words = {flat(w) for w in re.findall(r"\S+", source)}
    return len(words), sorted(w for w in words if len(w) > 2 and w not in have)


def check(job, root):
    with open(os.path.join(job, "job.json"), encoding="utf-8-sig") as f:
        ticket = json.load(f)
    r, course, found, looked = rules(root), ticket["course"], [], 0
    readers = {"pdf": read_pdf, "docx": read_docx, "pptx": read_pptx}
    for resource in ticket["resources"]:
        made = {}
        for o in resource["outputs"]:
            name, role = o["expectedName"], o.get("role")
            path = os.path.join(job, name)
            if o["format"] not in readers or not os.path.isfile(path):
                continue

            def add(kind, level, words):
                found.append({"file": name, "kind": kind, "level": level, "words": words})
            try:
                d = readers[o["format"]](path)
            except ImportError:
                raise
            except Exception as e:
                add("open", "stop", f"It couldn't be read ({type(e).__name__}). Make it again.")
                continue
            looked += 1
            made[(role, o.get("version"), o.get("differentiation"), o["format"])] = (name, d)
            f = fonts(d["chars"], r, role, course)
            if f:
                add("font", *f)
            if role == "student":
                if re.search(r"\bANSWER KEY\b", d["text"]):
                    add("student", "stop", "This student copy says ANSWER KEY. Check that the student and key files aren't swapped.")
                if re.search(r"\bPROVISIONAL\b", d["text"]):
                    add("student", "stop", "This student copy says PROVISIONAL. That belongs in the teacher notes only.")
            hit = PLACEHOLDER.search(d["text"])
            if hit:
                add("placeholder", "stop" if role == "student" else "look", f"It still has a placeholder: {hit.group(0)}")
            if d.get("off"):
                page, text = d["off"][0]
                more = f" ({len(d['off'])} places)" if len(d["off"]) > 1 else ""
                add("edge", "stop", f"Text runs off page {page}: {text}{more}")
            if d.get("blank"):
                add("blank", "look", "Blank page: " + ", ".join(map(str, d["blank"])))
        for (role, version, form, fmt), (name, d) in made.items():
            twin = made.get((role, version, form, "pdf"))
            if fmt == "pdf" or not twin:
                continue
            total, gone = missing_words(d["text"], twin[1]["text"])
            if gone:  # one or two can be a character the PDF spells differently
                found.append({"file": twin[0], "kind": "stale", "level": "stop" if len(gone) >= 3 else "look",
                              "words": f"It doesn't match {name}: {len(gone)} of the {total} words and numbers there {'is' if len(gone) == 1 else 'are'} not in the PDF ({', '.join(gone[:5])}). Make the PDF again from the finished file."})
    return {"looked": looked, "found": found}


def main():
    as_json = bool(globals().get("JOB"))
    try:
        out = check(HERE, os.getcwd())
    except ImportError as e:
        out = {"error": f"Python is missing {e.name}"}
    except Exception as e:
        out = {"error": f"{type(e).__name__}: {e}"[:300]}
    if as_json:
        print("\nCHECK " + json.dumps(out))
        return 0
    if "error" in out:
        print("The document check could not run: " + out["error"])
        return 2
    for p in out["found"]:
        print(("FIX   " if p["level"] == "stop" else "look  ") + p["file"] + ": " + p["words"])
    if any(p["level"] == "stop" for p in out["found"]):
        return 1
    print("${PASSED}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
`;

/**
 * The command that runs the script for a job, from the WorkWork folder. The folder goes in as base64, so no
 * folder name becomes shell syntax.
 */
export function checkCommand(exe, dir) {
  const b64 = btoa(String.fromCharCode(...new TextEncoder().encode(dir)));
  return `${exe} -B -X utf8 -c "import base64,os;JOB=base64.b64decode('${b64}').decode('utf-8');exec(compile(open(os.path.join(JOB,'${CHECK_SCRIPT}'),encoding='utf-8').read(),'check','exec'))"`;
}

/** What the script printed, as {looked, found} or {error}. Anything else counts as a check that couldn't run. */
export function readCheck(result) {
  const line = String(result?.stdout ?? '').split(/\r?\n/).findLast((l) => l.startsWith('CHECK '));
  try {
    const out = JSON.parse(line.slice(6));
    if (typeof out.error === 'string') return { error: out.error.slice(0, 300) };
    if (Array.isArray(out.found) && Number.isInteger(out.looked)) return { looked: out.looked, found: out.found.map((p) => ({ file: String(p.file), kind: String(p.kind), level: p.level === 'stop' ? 'stop' : 'look', words: String(p.words).slice(0, 400) })) };
  } catch { /* below */ }
  return { error: (String(result?.stderr ?? '').trim().split(/\r?\n/).pop() || 'it gave no answer').slice(0, 300) };
}

/** The problems that send a job back, as one line for the creator and the Queue; '' for none. */
export const stopWords = (check) => (check?.found ?? []).filter((p) => p.level === 'stop').map((p) => `${p.file}: ${p.words}`).join(' ');
