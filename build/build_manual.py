#!/usr/bin/env python3
"""Render the current manual's Markdown into matching HTML and PDF editions.

Run from any directory: python build/build_manual.py
Optional: --source PATH --html PATH --pdf PATH
The Markdown is the sole editorial source; generated files must not be edited.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import math
import re
import textwrap
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import urljoin

import markdown
from reportlab import rl_config
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate, Frame, KeepTogether, PageBreak, PageTemplate, Paragraph,
    Preformatted, Spacer, Table, TableStyle,
)
from reportlab.platypus.tableofcontents import TableOfContents

ROOT = Path(__file__).resolve().parents[1]
NAVY = colors.HexColor('#102e43')
TEAL = colors.HexColor('#067a78')
INK = colors.HexColor('#263847')
MUTED = colors.HexColor('#61717d')
PALE = colors.HexColor('#eff6f7')
RULE = colors.HexColor('#d8e3e8')
CSS = """
:root{--ink:#263847;--navy:#102e43;--teal:#067a78;--muted:#61717d;--rule:#d8e3e8}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:30px}
body{margin:0;background:#fff;color:var(--ink);font:16px/1.65 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
a{color:var(--teal);text-underline-offset:3px}a:hover{color:var(--navy)}
.top{border-bottom:1px solid var(--rule);padding:20px max(24px,calc((100vw - 1240px)/2));display:flex;gap:20px;align-items:center;justify-content:space-between}
.brand{font-weight:800;letter-spacing:.12em;color:var(--navy);text-decoration:none}.tools{display:flex;gap:22px;font-size:14px;flex-wrap:wrap}
.layout{max-width:1240px;margin:auto;display:grid;grid-template-columns:250px minmax(0,1fr);gap:52px;padding:42px 24px 80px}
aside{position:sticky;top:25px;align-self:start;max-height:calc(100vh - 50px);overflow:auto;font-size:13px;padding-right:12px}
aside h2{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--muted);margin:0 0 14px}
aside ul{padding-left:14px;margin:6px 0}aside>.toc>ul{padding-left:0;list-style:none}aside li{margin:7px 0}aside a{text-decoration:none;color:var(--muted)}aside a:hover{color:var(--teal)}
article{max-width:880px;min-width:0}.eyebrow{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.12em;color:var(--teal)}
h1,h2,h3,h4{color:var(--navy);line-height:1.22;letter-spacing:-.025em}h1{font-size:42px;margin:10px 0 28px}h2{font-size:26px;border-top:1px solid var(--rule);padding-top:30px;margin:45px 0 20px}h3{font-size:19px;margin:28px 0 14px}h4{font-size:16px}
p{margin:14px 0}li{padding-left:3px;margin:7px 0}blockquote{margin:22px 0;padding:5px 22px;border-left:3px solid var(--teal);background:#eff6f7}
table{width:100%;border-collapse:collapse;margin:23px 0;font-size:14px;line-height:1.5}th{text-align:left;background:var(--navy);color:white;font-weight:650}th,td{padding:12px 13px;vertical-align:top;border-bottom:1px solid var(--rule);overflow-wrap:anywhere}tr:nth-child(even) td{background:#f7fafb}
pre{padding:18px;border:1px solid var(--rule);border-radius:5px;background:#f6f8fa;font-size:12px;line-height:1.65;overflow:auto}code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.88em;overflow-wrap:anywhere}p code,li code,td code{background:#eff3f5;padding:2px 4px;border-radius:3px}pre code{font-size:inherit}
footer{border-top:1px solid var(--rule);max-width:1240px;margin:auto;padding:22px 24px 45px;color:var(--muted);font-size:12px;overflow-wrap:anywhere}.mobile-toc{display:none}
@media(max-width:950px){.layout{grid-template-columns:1fr;gap:12px;max-width:900px;padding-top:25px}aside{position:static;max-height:none;border-bottom:1px solid var(--rule);padding-bottom:20px}aside>.toc>ul{columns:2}aside .toc ul ul{display:none}h1{font-size:34px}h2{font-size:24px}}
@media(max-width:560px){.top{align-items:flex-start;flex-direction:column;gap:10px}.layout{padding-left:18px;padding-right:18px}aside>.toc>ul{columns:1}table{font-size:12px}th,td{padding:9px 7px}h1{font-size:30px}}
@media print{.top,aside,footer,.eyebrow{display:none}.layout{display:block;padding:0}article{max-width:none}body{font-size:10pt}h1{font-size:25pt}h2{font-size:17pt}pre{white-space:pre-wrap}a{color:inherit}h2,h3{break-after:avoid}table,pre{break-inside:avoid}}
"""


def text_of(el):
    return ''.join(el.itertext())


def links_for_output(root, absolute=False):
    for a in root.iter('a'):
        href = a.get('href', '')
        if href and not href.startswith(('#', 'https:', 'http:', 'mailto:', '/')):
            href = urljoin('https://aistress.si/docs/', href) if absolute else urljoin('/docs/', href)
        elif absolute and href.startswith('/'):
            href = urljoin('https://aistress.si', href)
        a.set('href', href)


def register_fonts():
    font_dir = Path('/usr/share/fonts/truetype/dejavu')
    definitions = {'Manual': 'DejaVuSans.ttf', 'Manual-Bold': 'DejaVuSans-Bold.ttf',
                   'Manual-Italic': 'DejaVuSans-Oblique.ttf', 'Manual-Mono': 'DejaVuSansMono.ttf'}
    for name, filename in definitions.items():
        path = font_dir / filename
        if not path.exists():
            raise RuntimeError('Install DejaVu Sans fonts to generate the PDF: ' + str(path))
        pdfmetrics.registerFont(TTFont(name, str(path)))
    pdfmetrics.registerFontFamily('Manual', normal='Manual', bold='Manual-Bold', italic='Manual-Italic', boldItalic='Manual-Bold')


def inline(el):
    """Translate the limited, source-owned Markdown HTML to ReportLab inline XML."""
    bits = [html.escape(el.text or '')]
    for child in el:
        content = inline(child)
        tag = child.tag
        if tag in ('strong', 'b'):
            bits.append('<b>' + content + '</b>')
        elif tag in ('em', 'i'):
            bits.append('<i>' + content + '</i>')
        elif tag == 'code':
            bits.append('<font name="Manual-Mono" size="8">' + content + '</font>')
        elif tag == 'a':
            target = html.escape(child.get('href', ''), quote=True)
            bits.append('<a href="' + target + '" color="#067a78">' + content + '</a>')
        elif tag == 'br':
            bits.append('<br/>')
        else:
            bits.append(content)
        bits.append(html.escape(child.tail or ''))
    return ''.join(bits)


class ManualDocument(BaseDocTemplate):
    def __init__(self, path, digest):
        self.digest = digest
        self.heading_counter = 0
        super().__init__(str(path), pagesize=A4, leftMargin=21*mm, rightMargin=21*mm,
                         topMargin=22*mm, bottomMargin=21*mm, title='AISTRESS | Current Index Manual',
                         author='AISTRESS', subject='Current methodology, data and operating controls')
        frame = Frame(self.leftMargin, self.bottomMargin, self.width, self.height,
                      leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates(PageTemplate(id='manual', frames=frame, onPage=self.page_chrome))

    def page_chrome(self, canvas, doc):
        canvas.saveState()
        w, h = A4
        canvas.setFont('Manual-Bold', 8)
        canvas.setFillColor(NAVY)
        canvas.drawString(doc.leftMargin, h-13*mm, 'AISTRESS')
        canvas.setFont('Manual', 7.5)
        canvas.setFillColor(MUTED)
        canvas.drawRightString(w-doc.rightMargin, h-13*mm, 'CURRENT INDEX MANUAL')
        canvas.setStrokeColor(RULE)
        canvas.line(doc.leftMargin, h-16*mm, w-doc.rightMargin, h-16*mm)
        canvas.line(doc.leftMargin, 15*mm, w-doc.rightMargin, 15*mm)
        canvas.setFont('Manual', 7)
        canvas.drawString(doc.leftMargin, 10.5*mm, 'Source SHA-256: ' + self.digest[:16] + '  |  aistress.si')
        canvas.drawRightString(w-doc.rightMargin, 10.5*mm, str(doc.page))
        canvas.restoreState()

    def afterFlowable(self, flowable):
        if isinstance(flowable, Paragraph) and hasattr(flowable, '_manual_anchor'):
            anchor = flowable._manual_anchor
            self.canv.bookmarkPage(anchor)
            if flowable.style.name == 'H2':
                self.canv.addOutlineEntry(flowable.getPlainText(), anchor, level=0, closed=False)
                self.notify('TOCEntry', (0, flowable.getPlainText(), self.page, anchor))


def make_pdf(root, output, digest):
    register_fonts()
    rl_config.invariant = 1
    styles = {
        'Body': ParagraphStyle('Body', fontName='Manual', fontSize=9.3, leading=14.1, textColor=INK, spaceAfter=8.5),
        'H1': ParagraphStyle('H1', fontName='Manual-Bold', fontSize=26, leading=31, textColor=NAVY, spaceBefore=10, spaceAfter=18),
        'H2': ParagraphStyle('H2', fontName='Manual-Bold', fontSize=16.5, leading=21, textColor=NAVY, spaceBefore=23, spaceAfter=12, keepWithNext=True),
        'H3': ParagraphStyle('H3', fontName='Manual-Bold', fontSize=11.4, leading=15.2, textColor=NAVY, spaceBefore=15, spaceAfter=8, keepWithNext=True),
        'H4': ParagraphStyle('H4', fontName='Manual-Bold', fontSize=10.2, leading=14, textColor=NAVY, spaceBefore=12, spaceAfter=7, keepWithNext=True),
        'Cell': ParagraphStyle('Cell', fontName='Manual', fontSize=7.8, leading=11.1, textColor=INK, splitLongWords=True),
        'HeadCell': ParagraphStyle('HeadCell', fontName='Manual-Bold', fontSize=7.8, leading=11.1, textColor=colors.white, splitLongWords=True),
        'Code': ParagraphStyle('Code', fontName='Manual-Mono', fontSize=7.2, leading=10, textColor=INK, leftIndent=9, rightIndent=9, spaceBefore=5, spaceAfter=12, borderWidth=.5, borderColor=RULE, borderPadding=9, backColor=colors.HexColor('#f6f8fa')),
        'Bullet': ParagraphStyle('Bullet', fontName='Manual', fontSize=9.3, leading=14.1, textColor=INK, leftIndent=13, firstLineIndent=0, bulletIndent=0, spaceAfter=6),
        'Quote': ParagraphStyle('Quote', fontName='Manual', fontSize=9.1, leading=14, textColor=NAVY, leftIndent=12, rightIndent=10, spaceBefore=5, spaceAfter=10, backColor=PALE, borderPadding=9),
        'TOC': ParagraphStyle('TOC', fontName='Manual', fontSize=9.1, leading=14, textColor=INK, spaceBefore=5, leftIndent=0, firstLineIndent=0),
        'Kicker': ParagraphStyle('Kicker', fontName='Manual-Bold', fontSize=9, leading=13, textColor=TEAL, spaceBefore=5, spaceAfter=8),
    }
    doc = ManualDocument(output, digest)
    story = []
    nodes = list(root)
    first_section = next((i for i, n in enumerate(nodes) if n.tag == 'h2'), len(nodes))

    def emit(el, target):
        tag = el.tag
        if tag in ('h1', 'h2', 'h3', 'h4'):
            p = Paragraph(inline(el), styles[tag.upper()])
            if el.get('id'):
                p._manual_anchor = el.get('id')
            target.append(p)
        elif tag == 'p':
            target.append(Paragraph(inline(el), styles['Body']))
        elif tag in ('ul', 'ol'):
            for idx, item in enumerate(el.findall('li'), 1):
                bullet = str(idx)+'.' if tag == 'ol' else '\u2022'
                chunks = [html.escape(item.text or '')]
                for child in item:
                    if child.tag in ('ul', 'ol'):
                        continue
                    if child.tag == 'p':
                        chunks.append(inline(child))
                    else:
                        stub = ET.Element('span')
                        stub.append(child)
                        chunks.append(inline(stub))
                target.append(Paragraph(''.join(chunks), styles['Bullet'], bulletText=bullet))
                for child in item:
                    if child.tag in ('ul', 'ol'):
                        emit(child, target)
        elif tag == 'pre':
            source = text_of(el).rstrip('\n')
            lines = []
            for line in source.splitlines():
                lines.extend(textwrap.wrap(line, width=101, break_long_words=True, break_on_hyphens=False, replace_whitespace=False, drop_whitespace=False) or [''])
            target.append(Preformatted('\n'.join(lines), styles['Code']))
        elif tag == 'table':
            rows = el.findall('.//tr')
            if not rows:
                return
            cells = [list(row) for row in rows]
            ncols = max(len(row) for row in cells)
            measure = []
            for col in range(ncols):
                lengths = [min(100, len(text_of(row[col]))) for row in cells if len(row) > col]
                measure.append(max(4, math.sqrt(max(lengths, default=10))))
            widths = [doc.width*x/sum(measure) for x in measure]
            data = [[Paragraph(inline(cell), styles['HeadCell'] if cell.tag == 'th' else styles['Cell']) for cell in row] for row in cells]
            table = Table(data, colWidths=widths, repeatRows=1, hAlign='LEFT')
            table.setStyle(TableStyle([
                ('BACKGROUND', (0,0), (-1,0), NAVY), ('VALIGN', (0,0), (-1,-1), 'TOP'),
                ('LEFTPADDING', (0,0), (-1,-1), 7), ('RIGHTPADDING', (0,0), (-1,-1), 7),
                ('TOPPADDING', (0,0), (-1,-1), 7), ('BOTTOMPADDING', (0,0), (-1,-1), 7),
                ('LINEBELOW', (0,0), (-1,-1), .35, RULE),
                ('ROWBACKGROUNDS', (0,1), (-1,-1), [colors.white, colors.HexColor('#f6f9fa')]),
            ]))
            target.extend([Spacer(1,5), table, Spacer(1,12)])
        elif tag == 'blockquote':
            for p in el:
                target.append(Paragraph(inline(p), styles['Quote']))
        elif tag == 'hr':
            target.append(Spacer(1,12))
        else:
            for child in el:
                emit(child, target)

    story.append(Paragraph('METHODOLOGY / DATA / OPERATING CONTROLS', styles['Kicker']))
    for node in nodes[:first_section]:
        emit(node, story)
    story.append(Spacer(1,12))
    story.append(Paragraph('Contents', styles['H2']))
    toc = TableOfContents()
    toc.levelStyles = [styles['TOC']]
    story.append(toc)
    story.append(PageBreak())
    for node in nodes[first_section:]:
        emit(node, story)
    doc.multiBuild(story)


def build(source, html_path, pdf_path):
    raw = source.read_text(encoding='utf-8')
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    md = markdown.Markdown(extensions=['tables', 'fenced_code', 'toc', 'sane_lists'],
                           extension_configs={'toc': {'toc_depth': '2-3'}}, output_format='xhtml')
    content = md.convert(raw)
    root = ET.fromstring('<main>' + content + '</main>')
    links_for_output(root)
    body = ''.join(ET.tostring(child, encoding='unicode', method='html') for child in root)
    html_path.write_text('''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AISTRESS | Current Index Manual</title><meta name="description" content="Current AISTRESS methodology, data processing, publication controls and operating limits, checked against the deployed implementation.">
<style>''' + CSS + '''</style></head><body>
<header class="top"><a class="brand" href="/">AISTRESS</a><nav class="tools" aria-label="Manual downloads"><a href="/current-index-manual.pdf">Download PDF</a><a href="/docs/current-index-manual.md">Markdown source</a><a href="/api/index">Current API status</a></nav></header>
<div class="layout"><aside aria-label="Contents"><h2>Contents</h2>''' + md.toc + '''</aside><article><div class="eyebrow">Methodology / Data / Operating controls</div>''' + body + '''</article></div>
<footer>This page and its PDF are generated from the same versioned Markdown source.<br>Source SHA-256: ''' + digest + '''</footer></body></html>\n''', encoding='utf-8')
    pdf_root = ET.fromstring('<main>' + content + '</main>')
    links_for_output(pdf_root, absolute=True)
    make_pdf(pdf_root, pdf_path, digest)
    print(f'Generated {html_path} ({html_path.stat().st_size:,} bytes)')
    print(f'Generated {pdf_path} ({pdf_path.stat().st_size:,} bytes)')
    print('Markdown SHA-256: ' + digest)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--source', type=Path, default=ROOT/'docs/current-index-manual.md')
    p.add_argument('--html', type=Path, default=ROOT/'manual.html')
    p.add_argument('--pdf', type=Path, default=ROOT/'current-index-manual.pdf')
    args = p.parse_args()
    build(args.source, args.html, args.pdf)
