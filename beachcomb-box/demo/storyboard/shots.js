/* Shot list, talk track and surface data for the Beachcomb over Box storyboard.
   Terminal output is not authored here: it comes from transcripts.js, which
   build.mjs generates from the captured runs in transcripts/. */

window.DRIVE = {
  before: [
    { name: "Archive", ext: "folder", size: null, id: null, note: "skipped by the pipeline" },
    { name: "2026-11-20 Vendor Sync Notes.md", ext: "md", size: 1231, id: "482191167962" },
    { name: "Certificate of Insurance - Reef Runner Logistics 2026.pdf", ext: "pdf", size: 2132, id: "300570246044" },
    { name: "Coconut Crate Supply - Supply Agreement - SIGNED.docx", ext: "docx", size: 37214, id: "146249587862", key: "crate" },
    { name: "Crew Emergency Contacts.docx", ext: "docx", size: 37181, id: "157408171094", key: "crew" },
    { name: "Freight Lanes and Rates.csv", ext: "csv", size: 365, id: "296679123160" },
    { name: "Invoices FY2026.xlsx", ext: "xlsx", size: 6129, id: "371896418170" },
    { name: "Palm Shade Cold Storage - Warehouse Lease - SIGNED.pdf", ext: "pdf", size: 2517, id: "323586119195", key: "palm" },
    { name: "Q4 Vendor Review.pptx", ext: "pptx", size: 36140, id: "877831428119" },
    { name: "Reef Runner Logistics - Master Services Agreement - DRAFT v2.docx", ext: "docx", size: 37251, id: "844264246577", key: "draft" },
    { name: "Reef Runner Logistics - Master Services Agreement - SIGNED.pdf", ext: "pdf", size: 2639, id: "355528051649", key: "signed" },
  ],
  /* What `npm run tide` does to the stand-in drive (exercise 04). */
  tide: {
    crate: { size: 37319, badge: "Changed", detail: "Amendment No. 1, signed 10 Dec 2026" },
    palm: { badge: "Removed", detail: "no longer in the folder", gone: true },
    added: { name: "Trade Wind Fuel - Fuel Supply Agreement - SIGNED.md", ext: "md", size: 992, id: "618014589185", key: "fuel", badge: "New", detail: "signed 20 Feb 2026, filed this week" },
  },
};

const Q_NOTICE = {
  spaceSlug: "driftwood-box",
  filters: [
    { key: "vendor", op: "exists" },
    { key: "notice-by", op: "gte", value: "2026-12-17" },
    { key: "notice-by", op: "lte", value: "2027-01-16" },
    { key: "beachcomb-source-status", op: "missing" },
  ],
  orderBy: { key: "notice-by", direction: "asc" },
  includeMetadata: true,
};
const Q_RENEWAL = {
  spaceSlug: "driftwood-box",
  filters: [
    { key: "vendor", op: "exists" },
    { key: "renewal-date", op: "gte", value: "2026-12-17" },
    { key: "renewal-date", op: "lte", value: "2027-03-17" },
    { key: "beachcomb-source-status", op: "missing" },
  ],
  orderBy: { key: "renewal-date", direction: "asc" },
  includeMetadata: true,
};
const Q_MISSING = {
  spaceSlug: "driftwood-box",
  filters: [{ key: "beachcomb-source-status", op: "eq", value: "missing" }],
  includeMetadata: true,
};

window.CHATS = {
  ask: {
    title: "Vendor renewals",
    user: "Which vendor contracts need notice in the next 30 days? Draft a heads-up for Leilani.",
    tools: [{ name: "context_query_pages_by_metadata", args: Q_NOTICE, result: "2 records" }],
    answer: [
      { p: "Two signed contracts have a notice deadline between 17 December 2026 and 16 January 2027." },
      {
        items: [
          {
            head: "Coconut Crate Supply",
            flag: "notice due today",
            body: "Notice by 17 Dec 2026. Renews 31 Jan 2027 with 45 days' notice, auto-renews, USD 64,800 a year.",
            src: ["vendor-contracts/coconut-crate-supply", "Box file 146249587862"],
          },
          {
            head: "Reef Runner Logistics",
            body: "Notice by 14 Jan 2027. Renews 15 Mar 2027 with 60 days' notice, auto-renews, USD 176,500 a year. The drive also holds a DRAFT v2 with a different date; the record follows the signed PDF.",
            src: ["vendor-contracts/reef-runner-logistics", "Box file 355528051649"],
          },
        ],
      },
      {
        draft: {
          to: "Leilani",
          text: "Two notice deadlines are coming up. Coconut Crate Supply: notice is due today, 17 December, or it auto-renews on 31 January at USD 64,800. Reef Runner Logistics: notice by 14 January. The sync notes have you deciding renew or re-tender by 10 January.",
        },
      },
    ],
  },
  again: {
    title: "Vendor renewals",
    user: "The drive changed this week. What's different for renewals?",
    tools: [
      { name: "context_query_pages_by_metadata", args: Q_NOTICE, result: "1 record", short: "notice-by in the next 30 days" },
      { name: "context_query_pages_by_metadata", args: Q_RENEWAL, result: "2 records", short: "renewal-date in the next 90 days" },
      { name: "context_query_pages_by_metadata", args: Q_MISSING, result: "1 record", short: "beachcomb-source-status eq missing" },
    ],
    answer: [
      { p: "Three things moved since the last run." },
      {
        items: [
          {
            head: "Coconut Crate Supply",
            flag: "no longer due",
            body: "Amendment No. 1 moved the renewal to 31 Jul 2027. Notice is now due 16 Jun 2027 and the annual value is USD 69,000.",
            src: ["vendor-contracts/coconut-crate-supply"],
          },
          {
            head: "Trade Wind Fuel",
            flag: "new",
            body: "Renews 28 Feb 2027 with 30 days' notice. Notice by 29 Jan 2027, USD 310,000 a year.",
            src: ["vendor-contracts/trade-wind-fuel", "Box file 618014589185"],
          },
          {
            head: "Palm Shade Cold Storage",
            flag: "source missing",
            body: "Its lease is no longer in the folder. The record is flagged, not deleted, and I've left it out of the lists above. Someone should confirm whether the lease ended or the file moved.",
            src: ["vendor-contracts/palm-shade-cold-storage"],
          },
        ],
      },
      { p: "Still due in the next 30 days: Reef Runner Logistics, notice by 14 Jan 2027." },
    ],
  },
};

window.ACTS = ["Open", "Combed", "Landed", "Asked", "Kept current", "Close"];

window.SHOTS = [
  {
    act: "Open", surface: "box", title: "The shared drive", hold: 10,
    line: "This is Mango Freight's shared drive. Ten files, six formats, and one question nobody can answer quickly: which vendor contracts renew next?",
    screen: "Box stand-in, All Files. Ten files and an Archive folder, with the stand-in's real names, sizes and file IDs.",
    view: { kind: "box", state: "list" },
    truth: "Mock of the Box file browser, labelled as a stand-in. File names, sizes and IDs are what Box Lagoon serves.",
  },
  {
    act: "Open", surface: "box", title: "Two traps in the folder", hold: 8,
    line: "The answer is in here. So is a superseded draft, and a file of crew home addresses.",
    screen: "Same listing. A preview opens on the Reef Runner draft beside the signed PDF, then on the crew file with its contents covered.",
    view: { kind: "box", state: "traps" },
    truth: "Clause text is quoted from the two Reef Runner files. The crew file's rows are covered on purpose.",
  },
  {
    act: "Combed", surface: "terminal", title: "One file, then a dry run", hold: 11,
    line: "Beachcomb reads the folder over MCP from one pipeline file. A dry run shows the plan and the cost before any model is called.",
    screen: "Left: beachcomb.yml, the Box source block and the three stages. Right: validate, then run --dry-run.",
    view: { kind: "term", scene: "plan", split: true },
    commands: ["cd 02-two-pass", "../lagoon.mjs validate beachcomb.yml", "../lagoon.mjs run beachcomb.yml --dry-run"],
    truth: "Real output. The dry run plans against the real models named in the file: 21 calls, no model called, nothing written.",
  },
  {
    act: "Combed", surface: "terminal", title: "Two passes", hold: 11,
    line: "Then two passes. A small model tags every file. A stronger one close-reads only the four contracts. The crew file never reaches the digest.",
    screen: "run -e parrot. Hold on the two select lines: 4 of 10 pass documentType, 9 of 10 pass personalData.",
    view: { kind: "term", scene: "run" },
    commands: ["../lagoon.mjs run beachcomb.yml -e parrot"],
    truth: "Real output from the stand-in model (the parrot). For the film, run without -e parrot so the model names on screen match the line.",
  },
  {
    act: "Combed", surface: "terminal", title: "Typed records", hold: 8,
    line: "One more stage turns each signed contract into a typed record, checked against a template before it's written.",
    screen: "coco page put for the template, then the records run. Hold on the three created records.",
    view: { kind: "term", scene: "records" },
    commands: [
      "cd ../03-typed-records",
      'npx coco page put driftwood-box/templates/vendor-contract --title "Vendor contract" --frontmatter "$(cat template/vendor-contract.json)" --file template/vendor-contract.md',
      "../lagoon.mjs run beachcomb.yml -e parrot",
    ],
    truth: "Real output, stand-in model. The workshop has not yet run output: records with a real model.",
  },
  {
    act: "Landed", surface: "coconut", title: "Pages in Coconut", hold: 9,
    line: "It all lands in Coconut as pages your team can read. Cited, versioned, and traceable to the run that wrote them.",
    screen: "The Driftwood Box space. Recent activity shows the beachcomb key writing pages; the Vendor contracts tab shows 3.",
    view: {
      kind: "coco",
      frames: [{
        label: "Space", img: "img/space.png", url: "spaces/driftwood-box",
        hl: [
          { x: 1200, y: 636, w: 300, h: 320 },
          { x: 428, y: 324, w: 158, h: 38 },
          { x: 348, y: 428, w: 280, h: 142 },
        ],
      }],
    },
    truth: "Real Coconut UI, captured from a local sandbox (v0.12.27). Not a mock.",
  },
  {
    act: "Landed", surface: "coconut", title: "The digest catches the trap", hold: 8,
    line: "The digest even catches the trap. The draft says February twenty-eighth. The signed contract says March fifteenth.",
    screen: "The drive digest page, scrolled to Where files disagree.",
    view: {
      kind: "coco",
      frames: [{
        label: "Digest", img: "img/digest.png", url: "pages/driftwood-box/mango-freight/drive-digest", scroll: 1010,
        hl: [{ x: 356, y: 1616, w: 764, h: 152, tag: "draft versus signed", pos: "in" }],
      }],
    },
    truth: "Real Coconut UI. The digest text is the stand-in model's output, copied from the files.",
  },
  {
    act: "Landed", surface: "coconut", title: "One record per contract", hold: 8,
    line: "Each record carries its renewal date, notice deadline, annual value, and the Box file it came from.",
    screen: "Vendor contracts table, then the Coconut Crate Supply record with its metadata card.",
    view: {
      kind: "coco",
      frames: [
        {
          label: "Records", img: "img/records-before.png", url: "spaces/driftwood-box?tab=vendor-contract",
          hl: [{ x: 952, y: 438, w: 372, h: 192 }],
        },
        {
          label: "Record", img: "img/record-crate-before.png", url: "pages/driftwood-box/vendor-contracts/coconut-crate-supply",
          hl: [
            { x: 370, y: 301, w: 1108, h: 41 },
            { x: 370, y: 383, w: 1108, h: 82 },
            { x: 370, y: 506, w: 1108, h: 41 },
          ],
        },
      ],
    },
    truth: "Real Coconut UI. Values come from the signed contract through the stand-in model.",
  },
  {
    act: "Asked", surface: "terminal", title: "A query, not a prompt", hold: 8,
    line: "So \u201cwhat renews in the next ninety days\u201d is a query. No model. Same answer every time.",
    screen: "npm run renewals, which prints the coco query it runs. Then the same by notice deadline.",
    view: { kind: "term", scene: "renewals" },
    commands: [
      "npm run renewals -- --as-of 2026-12-17",
      "npm run renewals -- --as-of 2026-12-17 --by notice-by --days 30",
      "npx coco query --space driftwood-box --filter 'vendor:exists' --filter 'renewal-date>=2026-12-17' --filter 'renewal-date<=2027-03-17' --filter 'beachcomb-source-status:missing' --order-by renewal-date",
    ],
    truth: "Real output. --as-of pins the film's today to 17 December 2026.",
  },
  {
    act: "Asked", surface: "claude", title: "Or ask Claude", hold: 11,
    line: "Or your team just asks Claude. It reads the same records through Coconut and answers with sources. Coconut Crate needs notice by the seventeenth. That's today.",
    screen: "Claude with the Coconut Context connector. One metadata query, two records, a drafted heads-up.",
    view: { kind: "claude", chat: "ask" },
    truth: "Scripted mock. The tool name and arguments match the Coconut Context connector; every figure is from the real records.",
  },
  {
    act: "Kept current", surface: "box", title: "The drive moves on", hold: 9,
    line: "Then the drive moves on. An amendment gets signed. A fuel contract is filed. A lease leaves the folder.",
    screen: "Box stand-in again. Coconut Crate is marked changed, Trade Wind Fuel appears, Palm Shade is gone.",
    view: { kind: "box", state: "changes" },
    commands: ["npm run tide"],
    truth: "Mock. npm run tide makes these three changes to the stand-in drive; on a real drive, people do.",
  },
  {
    act: "Kept current", surface: "terminal", title: "Only what changed", hold: 9,
    line: "Beachcomb spots what changed, and only that goes back to a model. Four calls, where the first run took thirteen.",
    screen: "changes, then run. Hold on 1 new, 1 changed, 1 deleted, then on 4 model calls + 9 reused.",
    view: { kind: "term", scene: "changes" },
    commands: [
      "cd ../04-incremental",
      "../lagoon.mjs changes ../03-typed-records/beachcomb.yml -e parrot",
      "../lagoon.mjs run ../03-typed-records/beachcomb.yml -e parrot",
    ],
    truth: "Real output, stand-in model. 13 calls on the first records run, 4 here.",
  },
  {
    act: "Kept current", surface: "coconut", title: "Flagged, not deleted", hold: 7,
    line: "The record whose file disappeared isn't deleted. It's flagged, for a person to decide.",
    screen: "Vendor contracts table with four rows, then the Palm Shade record and its three beachcomb-source fields.",
    view: {
      kind: "coco",
      frames: [
        {
          label: "Records", img: "img/records-after.png", url: "spaces/driftwood-box?tab=vendor-contract",
          hl: [
            { x: 349, y: 470, w: 1150, h: 52 },
            { x: 349, y: 523, w: 1150, h: 52 },
          ],
        },
        {
          label: "Flagged record", img: "img/record-palm-flagged.png", url: "pages/driftwood-box/vendor-contracts/palm-shade-cold-storage",
          hl: [{ x: 370, y: 383, w: 1108, h: 123 }],
        },
      ],
    },
    truth: "Real Coconut UI. The missing-since date is the capture date, 19 December; re-capture on the film date.",
  },
  {
    act: "Kept current", surface: "claude", title: "Ask again", hold: 5,
    line: "Ask again, and the answer has moved with the drive.",
    screen: "Same chat. Three queries, and an answer that names what changed.",
    view: { kind: "claude", chat: "again" },
    truth: "Scripted mock, figures from the real records after the second run.",
  },
  {
    act: "Close", surface: "card", title: "Close", hold: 9,
    line: "Combed. Landed. Asked. Kept current. A shared drive your team, and your agents, can finally rely on. That's Beachcomb and Coconut.",
    screen: "End card. The four words land one at a time.",
    view: { kind: "card" },
    truth: "",
  },
];
