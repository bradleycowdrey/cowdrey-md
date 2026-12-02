"""Facts about a PDF made by Save as PDF, for .github/workflows/pdf-check.yml.

Prints the page count, page sizes, the PDF title, whether the text can be extracted and how far the text sits from
the left edge (the margin), and draws each page as a PNG next to the output prefix. Exits with an error when the PDF
is missing or does not meet what was asked (--expect-pages, --paper, --margin, --title).

    python3 pdf_facts.py file.pdf out/prefix --expect-pages 2 --paper 612x792 --margin 72 --title "Report"
"""
import argparse
import sys


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pdf')
    ap.add_argument('prefix')
    ap.add_argument('--expect-pages', type=int, default=1)
    ap.add_argument('--paper', default='')
    ap.add_argument('--margin', type=float, default=None)
    ap.add_argument('--title', default='')
    a = ap.parse_args()
    problems = []
    try:
        from pypdf import PdfReader
        r = PdfReader(a.pdf)
    except Exception as e:  # missing or unreadable
        print(f'PDF: FAIL could not read {a.pdf}: {e}')
        sys.exit(1)
    pages = len(r.pages)
    sizes = sorted({(round(float(p.mediabox.width), 1), round(float(p.mediabox.height), 1)) for p in r.pages})
    print(f'pages: {pages}')
    print(f'page sizes (points): {sizes}')
    meta = r.metadata or {}
    print(f'PDF title: {meta.get("/Title")!r}; made by: {meta.get("/Creator")!r} / {meta.get("/Producer")!r}')
    if pages < a.expect_pages:
        problems.append(f'expected at least {a.expect_pages} pages, got {pages}')
    if a.paper:
        w, h = (float(x) for x in a.paper.split('x'))
        if any(abs(sw - w) > 2 or abs(sh - h) > 2 for sw, sh in sizes):
            problems.append(f'expected paper {a.paper}, got {sizes}')
    text = ''
    xs = []
    for p in r.pages:
        def visit(t, cm, tm, font, size):
            if t.strip():
                xs.append(tm[4] * cm[0] + tm[5] * cm[2] + cm[4])
        text += p.extract_text(visitor_text=visit) + '\n'
    words = len(text.split())
    print(f'extractable words: {words}')
    print('first text: ' + ' '.join(text.split()[:30]))
    if words < 20:
        problems.append('little or no extractable text')
    if a.title and a.title not in text:
        problems.append(f'"{a.title}" not found in the text')
    if xs:
        left = min(x for x in xs if x > 0) if any(x > 0 for x in xs) else min(xs)
        print(f'leftmost text at x = {left:.1f} pt')
        if a.margin is not None and not (a.margin - 8 <= left <= a.margin + 30):
            problems.append(f'left margin {left:.1f} pt, expected about {a.margin} pt')
    try:
        import pypdfium2 as pdfium
        doc = pdfium.PdfDocument(a.pdf)
        for i in range(min(len(doc), 4)):
            doc[i].render(scale=1.2).to_pil().save(f'{a.prefix}-p{i + 1}.png')
        print(f'drew {min(len(doc), 4)} page(s) as {a.prefix}-pN.png')
    except Exception as e:
        print(f'could not draw the pages: {e}')
    if problems:
        print('PDF: FAIL ' + '; '.join(problems))
        sys.exit(1)
    print('PDF: PASS')


if __name__ == '__main__':
    main()
