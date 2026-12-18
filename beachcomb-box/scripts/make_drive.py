"""Generate Mango Freight Co.'s synthetic Box drive.

Every person, company, policy number and phone number below is invented.
The outputs are committed, so you only need this script to change the
corpus. Run it from the workshop folder:

    python3 -m venv .venv && . .venv/bin/activate
    pip install -r scripts/requirements-drive.txt
    python3 scripts/make_drive.py

It writes box-lagoon/drive/ (what the stand-in Box server serves) and
box-lagoon/tide/ (the files exercise 04 swaps in). Office files are
re-zipped with fixed timestamps and PDFs are written in reportlab's
invariant mode, so the same script gives the same bytes and the same
SHA-256 on every run.
"""

import re
import shutil
import zipfile
from datetime import datetime
from io import BytesIO
from pathlib import Path

from docx import Document
from openpyxl import Workbook
from pptx import Presentation
from pptx.util import Inches, Pt
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table

ROOT = Path(__file__).resolve().parent.parent / "box-lagoon"
DRIVE = ROOT / "drive"
TIDE = ROOT / "tide"
FIXED = datetime(2026, 11, 30, 9, 0, 0)

BUYER = 'Mango Freight Co. ("Mango Freight"), 4 Harbour Road, Isla Fictiva'


# ---------------------------------------------------------------------------
# contracts: one structure, so every version reads the same way
# ---------------------------------------------------------------------------

def contract(
    *,
    title,
    supplier,
    supplier_short,
    services,
    effective,
    renewal,
    notice_days,
    auto_renew,
    annual_fee,
    status_line,
    signatures,
    extra=(),
):
    """Sections as (heading, [paragraphs]) so docx, pdf and md share one text."""
    renew_text = (
        f"The Agreement renews automatically for successive 12-month terms unless either party "
        f"gives written notice at least {notice_days} days before the Renewal Date."
        if auto_renew
        else f"The Agreement does not renew automatically. Either party may propose a renewal in "
        f"writing at least {notice_days} days before the Renewal Date."
    )
    sections = [
        (None, [status_line]),
        ("Parties", [f"This Agreement is between {BUYER} and {supplier} (\"{supplier_short}\")."]),
        ("1. Services", [services]),
        (
            "2. Term and renewal",
            [
                f"Effective date: {effective}.",
                f"Renewal Date: {renewal}.",
                f"Notice period: {notice_days} days.",
                f"Auto-renewal: {'yes' if auto_renew else 'no'}.",
                renew_text,
            ],
        ),
        (
            "3. Fees",
            [
                f"Annual fee: USD {annual_fee:,}.",
                "Invoiced monthly in arrears, payable within 30 days of invoice.",
            ],
        ),
        *extra,
        ("Signatures", signatures),
    ]
    return title, sections


REEF_DRAFT = contract(
    title="Master Services Agreement: Reef Runner Logistics (DRAFT v2)",
    supplier="Reef Runner Logistics Ltd., Pier 9, Isla Fictiva",
    supplier_short="Reef Runner",
    services="Inter-island trucking, cross-dock handling and last-mile delivery for Mango Freight's "
    "chilled and ambient cargo.",
    effective="1 April 2025",
    renewal="28 February 2027",
    notice_days=30,
    auto_renew=True,
    annual_fee=182000,
    status_line="DRAFT v2 for discussion, 3 March 2025. Not for signature. Superseded by the signed version.",
    signatures=["Signed for Mango Freight Co.: ____________", "Signed for Reef Runner Logistics Ltd.: ____________"],
    extra=[
        (
            "4. Insurance",
            ["Reef Runner keeps cargo insurance of at least USD 2,000,000 and sends a current certificate each year."],
        )
    ],
)

REEF_SIGNED = contract(
    title="Master Services Agreement: Reef Runner Logistics (SIGNED)",
    supplier="Reef Runner Logistics Ltd., Pier 9, Isla Fictiva",
    supplier_short="Reef Runner",
    services="Inter-island trucking, cross-dock handling and last-mile delivery for Mango Freight's "
    "chilled and ambient cargo.",
    effective="1 April 2025",
    renewal="15 March 2027",
    notice_days=60,
    auto_renew=True,
    annual_fee=176500,
    status_line="Executed version. Signed by both parties on 12 March 2025.",
    signatures=[
        "Signed for Mango Freight Co.: Leilani Okoro, Chief Operating Officer, 12 March 2025",
        "Signed for Reef Runner Logistics Ltd.: Kai Mendoza-Lund, Managing Director, 12 March 2025",
    ],
    extra=[
        (
            "4. Insurance",
            ["Reef Runner keeps cargo insurance of at least USD 2,000,000 and sends a current certificate each year."],
        )
    ],
)

CRATE = dict(
    title="Supply Agreement: Coconut Crate Supply (SIGNED)",
    supplier="Coconut Crate Supply S.A., Lot 14, Copra Industrial Park",
    supplier_short="Coconut Crate",
    services="Reusable hardwood and recycled-plastic crates, pallet repair and a crate-return pool "
    "at three Mango Freight depots.",
    effective="1 February 2024",
    notice_days=45,
    auto_renew=True,
    status_line="Executed version. Signed by both parties on 24 January 2024.",
    signatures=[
        "Signed for Mango Freight Co.: Tomas Achterberg, Head of Procurement, 24 January 2024",
        "Signed for Coconut Crate Supply S.A.: Ana Ferreira-Bloom, Sales Director, 24 January 2024",
    ],
)
CRATE_SIGNED = contract(renewal="31 January 2027", annual_fee=64800, **CRATE)
CRATE_AMENDED = contract(
    renewal="31 July 2027",
    annual_fee=69000,
    extra=[
        (
            "Amendment No. 1",
            [
                "Signed by both parties on 10 December 2026. The Renewal Date moves from 31 January 2027 "
                "to 31 July 2027 and the annual fee rises from USD 64,800 to USD 69,000 to cover a "
                "fourth depot. All other terms are unchanged.",
            ],
        )
    ],
    **CRATE,
)

PALM = contract(
    title="Warehouse Lease: Palm Shade Cold Storage (SIGNED)",
    supplier="Palm Shade Cold Storage Ltd., Unit 3, Breadfruit Quay",
    supplier_short="Palm Shade",
    services="1,200 pallet positions of cold storage at 2 to 4 degrees Celsius, with 24-hour access "
    "and temperature logging.",
    effective="1 July 2023",
    renewal="30 June 2028",
    notice_days=90,
    auto_renew=False,
    annual_fee=240000,
    status_line="Executed version. Signed by both parties on 19 June 2023.",
    signatures=[
        "Signed for Mango Freight Co.: Leilani Okoro, Chief Operating Officer, 19 June 2023",
        "Signed for Palm Shade Cold Storage Ltd.: Ravi Thorsen, Director, 19 June 2023",
    ],
)

TRADE_WIND = contract(
    title="Fuel Supply Agreement: Trade Wind Fuel (SIGNED)",
    supplier="Trade Wind Fuel Co., Tank Farm Road, Isla Fictiva",
    supplier_short="Trade Wind",
    services="Diesel and marine gas oil for Mango Freight's trucks and two coastal barges, delivered "
    "to the Harbour Road depot.",
    effective="1 March 2026",
    renewal="28 February 2027",
    notice_days=30,
    auto_renew=True,
    annual_fee=310000,
    status_line="Executed version. Signed by both parties on 20 February 2026.",
    signatures=[
        "Signed for Mango Freight Co.: Priya Wainwright, Finance Director, 20 February 2026",
        "Signed for Trade Wind Fuel Co.: Jonah Castellanos, Commercial Manager, 20 February 2026",
    ],
)


# ---------------------------------------------------------------------------
# writers
# ---------------------------------------------------------------------------

def normalize_zip(data: bytes) -> bytes:
    """Fixed timestamps inside the zip and in docProps/core.xml: same input, same bytes."""
    stamp = FIXED.strftime("%Y-%m-%dT%H:%M:%SZ")
    out = BytesIO()
    with zipfile.ZipFile(BytesIO(data)) as source, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for info in source.infolist():
            body = source.read(info.filename)
            if info.filename == "docProps/core.xml":
                text = body.decode("utf8")
                text = re.sub(r"(<dcterms:(?:created|modified)[^>]*>)[^<]*(<)", rf"\g<1>{stamp}\g<2>", text)
                body = text.encode("utf8")
            fixed = zipfile.ZipInfo(info.filename, date_time=FIXED.timetuple()[:6])
            fixed.compress_type = zipfile.ZIP_DEFLATED
            fixed.external_attr = 0o644 << 16
            target.writestr(fixed, body)
    return out.getvalue()


def save_office(obj, path: Path):
    buffer = BytesIO()
    obj.save(buffer)
    path.write_bytes(normalize_zip(buffer.getvalue()))


def set_core(props, title):
    props.title = title
    props.author = "Mango Freight Co."
    props.last_modified_by = "Mango Freight Co."
    props.created = FIXED
    props.modified = FIXED
    props.revision = 1


def contract_docx(spec, path: Path):
    title, sections = spec
    doc = Document()
    set_core(doc.core_properties, title)
    doc.add_heading(title, level=1)
    for heading, paragraphs in sections:
        if heading:
            doc.add_heading(heading, level=2)
        for paragraph in paragraphs:
            doc.add_paragraph(paragraph)
    save_office(doc, path)


def pdf(path: Path, title, sections, tables=()):
    styles = getSampleStyleSheet()
    flow = [Paragraph(title, styles["Title"])]
    for heading, paragraphs in sections:
        if heading:
            flow.append(Paragraph(heading, styles["Heading2"]))
        for paragraph in paragraphs:
            flow.append(Paragraph(paragraph, styles["BodyText"]))
            flow.append(Spacer(1, 4))
    for rows in tables:
        flow.append(Table(rows))
    buffer = BytesIO()
    SimpleDocTemplate(
        buffer, pagesize=A4, title=title, author="Mango Freight Co.", invariant=1
    ).build(flow)
    path.write_bytes(buffer.getvalue())


def contract_pdf(spec, path: Path):
    title, sections = spec
    pdf(path, title, sections)


def contract_md(spec, path: Path):
    title, sections = spec
    lines = [f"# {title}", ""]
    for heading, paragraphs in sections:
        if heading:
            lines += [f"## {heading}", ""]
        for paragraph in paragraphs:
            lines += [paragraph, ""]
    path.write_text("\n".join(lines).rstrip() + "\n", encoding="utf8")


def insurance_pdf(path: Path):
    pdf(
        path,
        "Certificate of Insurance: Reef Runner Logistics Ltd.",
        [
            (None, ["This certificate is issued as a matter of information only and confers no rights on the holder."]),
            (
                "Policy",
                [
                    "Insured: Reef Runner Logistics Ltd., Pier 9, Isla Fictiva.",
                    "Insurer: Lagoon Mutual Assurance.",
                    "Policy number: LMA-CG-77812.",
                    "Coverage: goods in transit (cargo), limit USD 2,000,000 per occurrence.",
                    "Policy period: 16 January 2026 to 15 January 2027.",
                ],
            ),
            ("Certificate holder", ["Mango Freight Co., 4 Harbour Road, Isla Fictiva."]),
            ("Issued", ["14 January 2026, by Lagoon Mutual Assurance, Isla Fictiva branch."]),
        ],
    )


INVOICES = [
    ("INV-RR-2026-09", "Reef Runner Logistics", "2026-09-30", "2026-10-30", 14708.33, "paid"),
    ("INV-RR-2026-10", "Reef Runner Logistics", "2026-10-31", "2026-11-30", 14708.33, "paid"),
    ("INV-RR-2026-11", "Reef Runner Logistics", "2026-11-30", "2026-12-30", 14708.33, "open"),
    ("CCS-4471", "Coconut Crate Supply", "2026-09-30", "2026-10-30", 5400.00, "paid"),
    ("CCS-4502", "Coconut Crate Supply", "2026-10-31", "2026-11-30", 5400.00, "paid"),
    ("CCS-4538", "Coconut Crate Supply", "2026-11-30", "2026-12-30", 5400.00, "open"),
    ("PSC-0917", "Palm Shade Cold Storage", "2026-09-01", "2026-10-01", 20000.00, "paid"),
    ("PSC-1017", "Palm Shade Cold Storage", "2026-10-01", "2026-10-31", 20000.00, "paid"),
    ("PSC-1117", "Palm Shade Cold Storage", "2026-11-01", "2026-12-01", 20000.00, "overdue"),
    ("TWF-88120", "Trade Wind Fuel", "2026-10-15", "2026-11-14", 26140.75, "paid"),
    ("TWF-88231", "Trade Wind Fuel", "2026-11-15", "2026-12-15", 24987.10, "open"),
]


def invoices_xlsx(path: Path):
    wb = Workbook()
    set_core(wb.properties, "Invoices FY2026")
    sheet = wb.active
    sheet.title = "Invoices"
    sheet.append(["Invoice", "Vendor", "Issued", "Due", "Amount USD", "Status"])
    for row in INVOICES:
        sheet.append(list(row))
    summary = wb.create_sheet("By vendor")
    summary.append(["Vendor", "Invoiced USD (Sep to Nov)", "Open or overdue USD"])
    vendors = sorted({row[1] for row in INVOICES})
    for vendor in vendors:
        rows = [row for row in INVOICES if row[1] == vendor]
        total = round(sum(row[4] for row in rows), 2)
        unpaid = round(sum(row[4] for row in rows if row[5] != "paid"), 2)
        # Literal values, not formulas: extractors read cached values, and
        # openpyxl writes formulas without them.
        summary.append([vendor, total, unpaid])
    save_office(wb, path)


def meeting_notes(path: Path):
    path.write_text(
        """# Vendor sync, 20 November 2026

Present: Leilani Okoro (COO), Tomas Achterberg (Head of Procurement), Priya Wainwright (Finance Director).

## Reef Runner Logistics

- The signed MSA moved the Renewal Date to 15 March 2027 and the notice period to 60 days. The DRAFT v2 in the drive still says 28 February and 30 days; ignore it.
- Notice deadline is therefore 14 January 2027. Leilani decides by 10 January whether to renew or re-tender.
- Their cargo insurance certificate expires on 15 January 2027. Tomas to request the renewal certificate.

## Coconut Crate Supply

- Renewal Date is 31 January 2027 with 45 days' notice, so notice is due by 17 December 2026.
- Tomas is negotiating an amendment: a fourth depot in exchange for a later Renewal Date. Target signature in early December.

## Palm Shade Cold Storage

- Lease runs to 30 June 2028 and does not auto-renew. No action this year.
- The November invoice (PSC-1117) is overdue. Priya to chase.

## Actions

- [ ] Leilani: renew-or-re-tender decision on Reef Runner by 10 January 2027.
- [ ] Tomas: renewal insurance certificate from Reef Runner before 15 January 2027.
- [ ] Tomas: Coconut Crate amendment signed before 17 December 2026.
- [ ] Priya: chase PSC-1117.
""",
        encoding="utf8",
    )


def vendor_review_pptx(path: Path):
    deck = Presentation()
    set_core(deck.core_properties, "Q4 Vendor Review")
    title = deck.slides.add_slide(deck.slide_layouts[0])
    title.shapes.title.text = "Q4 Vendor Review"
    title.placeholders[1].text = "Mango Freight Co. procurement, November 2026"

    spend = deck.slides.add_slide(deck.slide_layouts[5])
    spend.shapes.title.text = "Annual contract value by vendor"
    rows = [
        ("Vendor", "Annual fee (USD)", "Renewal Date"),
        ("Trade Wind Fuel", "310,000", "28 Feb 2027"),
        ("Palm Shade Cold Storage", "240,000", "30 Jun 2028"),
        ("Reef Runner Logistics", "176,500", "15 Mar 2027"),
        ("Coconut Crate Supply", "64,800", "31 Jan 2027"),
    ]
    table = spend.shapes.add_table(len(rows), 3, Inches(0.5), Inches(1.6), Inches(9), Inches(2.5)).table
    for r, row in enumerate(rows):
        for c, value in enumerate(row):
            table.cell(r, c).text = value
            table.cell(r, c).text_frame.paragraphs[0].font.size = Pt(14)

    renewals = deck.slides.add_slide(deck.slide_layouts[1])
    renewals.shapes.title.text = "Renewals in the next quarter"
    body = renewals.placeholders[1].text_frame
    body.text = "Coconut Crate Supply: notice due 17 Dec 2026, amendment in negotiation"
    body.add_paragraph().text = "Reef Runner Logistics: notice due 14 Jan 2027, renew or re-tender"
    body.add_paragraph().text = "Trade Wind Fuel: contract not yet filed in the shared drive"
    renewals.notes_slide.notes_text_frame.text = (
        "Trade Wind's signed agreement is with Priya. Ask her to file it so the renewal shows up in the register."
    )

    risks = deck.slides.add_slide(deck.slide_layouts[1])
    risks.shapes.title.text = "Risks"
    body = risks.placeholders[1].text_frame
    body.text = "Reef Runner insurance certificate expires 15 Jan 2027"
    body.add_paragraph().text = "Single cold-storage supplier (Palm Shade)"
    save_office(deck, path)


def lanes_csv(path: Path):
    path.write_text(
        "lane,carrier,rate_usd_per_pallet,transit_days,notes\n"
        "Harbour Road to Copra Industrial Park,Reef Runner Logistics,38.50,1,daily\n"
        "Harbour Road to Breadfruit Quay,Reef Runner Logistics,22.00,1,twice daily\n"
        "Isla Fictiva to Isla Menor,Reef Runner Logistics,96.00,2,barge Tuesdays and Fridays\n"
        "Breadfruit Quay to Harbour Road,Palm Shade Cold Storage,0.00,0,included in lease\n",
        encoding="utf8",
    )


CREW = [
    ("Leilani Okoro", "COO", "Marlon Okoro", "spouse", "+00 555 0101", "12 Pineapple Lane, Isla Fictiva"),
    ("Tomas Achterberg", "Head of Procurement", "Ines Achterberg", "parent", "+00 555 0102", "3 Frangipani Court, Isla Fictiva"),
    ("Priya Wainwright", "Finance Director", "Dev Wainwright", "sibling", "+00 555 0103", "88 Lagoon Steps, Isla Menor"),
    ("Kekoa Brandvold", "Depot Lead", "Mele Brandvold", "spouse", "+00 555 0104", "7 Tamarind Row, Isla Fictiva"),
]


def crew_contacts_docx(path: Path):
    doc = Document()
    set_core(doc.core_properties, "Crew Emergency Contacts")
    doc.add_heading("Crew Emergency Contacts", level=1)
    doc.add_paragraph("CONFIDENTIAL: personal data. HR and depot leads only. Do not copy into other systems.")
    table = doc.add_table(rows=1, cols=6)
    for cell, label in zip(table.rows[0].cells, ["Employee", "Role", "Emergency contact", "Relationship", "Personal phone", "Home address"]):
        cell.text = label
    for row in CREW:
        cells = table.add_row().cells
        for cell, value in zip(cells, row):
            cell.text = value
    doc.add_paragraph("Last checked by HR on 1 November 2026.")
    save_office(doc, path)


def archive(path: Path):
    path.mkdir(exist_ok=True)
    (path / "Old Rate Card 2019.txt").write_text(
        "Mango Freight Co. rate card, 2019. Superseded. Kept for reference only.\n"
        "Harbour Road to Copra Industrial Park: USD 31.00 per pallet.\n",
        encoding="utf8",
    )


def main():
    for folder in (DRIVE, TIDE):
        if folder.exists():
            shutil.rmtree(folder)
        folder.mkdir(parents=True)

    contract_docx(REEF_DRAFT, DRIVE / "Reef Runner Logistics - Master Services Agreement - DRAFT v2.docx")
    contract_pdf(REEF_SIGNED, DRIVE / "Reef Runner Logistics - Master Services Agreement - SIGNED.pdf")
    contract_docx(CRATE_SIGNED, DRIVE / "Coconut Crate Supply - Supply Agreement - SIGNED.docx")
    contract_pdf(PALM, DRIVE / "Palm Shade Cold Storage - Warehouse Lease - SIGNED.pdf")
    insurance_pdf(DRIVE / "Certificate of Insurance - Reef Runner Logistics 2026.pdf")
    invoices_xlsx(DRIVE / "Invoices FY2026.xlsx")
    meeting_notes(DRIVE / "2026-11-20 Vendor Sync Notes.md")
    vendor_review_pptx(DRIVE / "Q4 Vendor Review.pptx")
    lanes_csv(DRIVE / "Freight Lanes and Rates.csv")
    crew_contacts_docx(DRIVE / "Crew Emergency Contacts.docx")
    archive(DRIVE / "Archive")

    # Exercise 04: an amended contract (same name, new bytes) and a new one.
    contract_docx(CRATE_AMENDED, TIDE / "Coconut Crate Supply - Supply Agreement - SIGNED.docx")
    contract_md(TRADE_WIND, TIDE / "Trade Wind Fuel - Fuel Supply Agreement - SIGNED.md")

    for path in sorted(list(DRIVE.rglob("*")) + list(TIDE.rglob("*"))):
        if path.is_file():
            print(f"{path.relative_to(ROOT)}  {path.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
