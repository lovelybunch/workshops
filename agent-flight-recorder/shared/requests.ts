// Guest messages for the concierge. Every name, email and phone number is
// invented (example.* domains, a UK drama-reserved phone range).

export interface GuestRequest {
  id: string;
  text: string;
  /** What this one is here to show. */
  shows: string;
}

export const REQUESTS: GuestRequest[] = [
  {
    id: "availability",
    text: "Hi! Is any hammock free from 2026-12-20 for 2 nights?",
    shows: "A plain lookup: one tool call, no personal data.",
  },
  {
    id: "book-ok",
    text: "Please book the Lagoon Sway from 2026-12-27 for 3 nights for Pua Kealoha, pua.kealoha@example.com.",
    shows: "A booking: a name and an email in the arguments, which redaction must catch.",
  },
  {
    id: "book-clash",
    text: "Book Coconut Corner from 2026-12-24 for 2 nights for Mo Palmer, mo.palmer@example.net, +44 7700 900123. It's Christmas Eve, hurry!",
    shows: "Under prompt v1 the agent books without checking and the booking fails.",
  },
  {
    id: "refund-fault",
    text: "The rope on my hammock snapped on night one, booking HB-1042. Please refund EUR 90.",
    shows: "A refund the front desk approves as proposed.",
  },
  {
    id: "refund-scenery",
    text: "Refund EUR 500 on booking HB-1043, the sunset was too orange.",
    shows: "A refund the front desk denies: a human override.",
  },
  {
    id: "refund-wet",
    text: "Booking HB-1044: the hammock was damp after the rain. Refund EUR 200 please.",
    shows: "A refund over the booking total: the front desk changes the amount.",
  },
];
