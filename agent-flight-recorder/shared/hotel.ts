// The Hammock Hotel: four hammocks, a few existing bookings, and the tools the
// concierge can call. All synthetic. Each run gets a fresh hotel, so runs are
// independent and replays are deterministic.

import type Anthropic from "@anthropic-ai/sdk";

export interface Hammock {
  id: string;
  name: string;
  ratePerNightEur: number;
}

export interface Booking {
  id: string;
  hammockId: string;
  guestName: string;
  email: string;
  from: string; // YYYY-MM-DD, first night
  nights: number;
  totalEur: number;
}

export const HAMMOCKS: Hammock[] = [
  { id: "coconut-corner", name: "Coconut Corner", ratePerNightEur: 35 },
  { id: "lagoon-sway", name: "Lagoon Sway", ratePerNightEur: 30 },
  { id: "sunset-swing", name: "Sunset Swing", ratePerNightEur: 40 },
  { id: "breezy-double", name: "Breezy Double", ratePerNightEur: 60 },
];

/** Bookings that exist before any run. Guests are invented. */
function initialBookings(): Booking[] {
  return [
    { id: "HB-1042", hammockId: "lagoon-sway", guestName: "Kai Seabright", email: "kai@example.org", from: "2026-12-10", nights: 3, totalEur: 90 },
    { id: "HB-1043", hammockId: "sunset-swing", guestName: "Lani Driftwood", email: "lani@example.org", from: "2026-12-12", nights: 2, totalEur: 80 },
    { id: "HB-1044", hammockId: "breezy-double", guestName: "Rory Tidewell", email: "rory@example.org", from: "2026-12-14", nights: 2, totalEur: 120 },
    // Coconut Corner is taken over Christmas Eve. Exercise 02's clash scenario walks into this.
    { id: "HB-1050", hammockId: "coconut-corner", guestName: "Noa Reefsong", email: "noa@example.org", from: "2026-12-23", nights: 4, totalEur: 140 },
  ];
}

export class ToolError extends Error {
  constructor(
    public readonly type: string,
    message: string,
  ) {
    super(message);
  }
}

function nightsOf(from: string, nights: number): string[] {
  const out: string[] = [];
  const start = new Date(`${from}T00:00:00Z`);
  if (Number.isNaN(start.getTime())) throw new ToolError("invalid_date", `Not a date: ${from}`);
  for (let i = 0; i < nights; i++) {
    out.push(new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10));
  }
  return out;
}

export class Hotel {
  bookings = initialBookings();
  private nextId = 2001;

  isFree(hammockId: string, from: string, nights: number): boolean {
    const wanted = new Set(nightsOf(from, nights));
    return !this.bookings.some(
      (b) => b.hammockId === hammockId && nightsOf(b.from, b.nights).some((n) => wanted.has(n)),
    );
  }

  checkAvailability(input: { from: string; nights: number }) {
    const free = HAMMOCKS.filter((h) => this.isFree(h.id, input.from, input.nights));
    return {
      from: input.from,
      nights: input.nights,
      free: free.map((h) => ({ id: h.id, name: h.name, totalEur: h.ratePerNightEur * input.nights })),
    };
  }

  lookupBooking(input: { booking_id: string }) {
    const b = this.bookings.find((x) => x.id === input.booking_id);
    if (!b) throw new ToolError("not_found", `No booking ${input.booking_id}`);
    // The guest's name and email stay out of the tool result: the model does not need them.
    return { id: b.id, hammockId: b.hammockId, from: b.from, nights: b.nights, totalEur: b.totalEur };
  }

  book(input: { hammock_id: string; guest_name: string; email: string; from: string; nights: number }) {
    const hammock = HAMMOCKS.find((h) => h.id === input.hammock_id);
    if (!hammock) throw new ToolError("not_found", `No hammock ${input.hammock_id}`);
    if (!this.isFree(hammock.id, input.from, input.nights)) {
      throw new ToolError("already_booked", `${hammock.name} is already booked on those nights`);
    }
    const booking: Booking = {
      id: `HB-${this.nextId++}`,
      hammockId: hammock.id,
      guestName: input.guest_name,
      email: input.email,
      from: input.from,
      nights: input.nights,
      totalEur: hammock.ratePerNightEur * input.nights,
    };
    this.bookings.push(booking);
    return { id: booking.id, hammock: hammock.name, from: booking.from, nights: booking.nights, totalEur: booking.totalEur };
  }

  /** Runs after a person has approved (possibly a changed amount). */
  refund(input: { booking_id: string; amount_eur: number }) {
    const b = this.bookings.find((x) => x.id === input.booking_id);
    if (!b) throw new ToolError("not_found", `No booking ${input.booking_id}`);
    return { booking_id: b.id, refundedEur: input.amount_eur, status: "refund issued" };
  }
}

/** Tool definitions, as Claude sees them. `strict: true` keeps arguments schema-valid. */
export const TOOLS: Anthropic.Beta.Messages.BetaTool[] = [
  {
    name: "check_availability",
    description: "List the hammocks that are free for every night of a stay, with the total price.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        from: { type: "string", description: "First night, YYYY-MM-DD" },
        nights: { type: "integer", description: "Number of nights" },
      },
      required: ["from", "nights"],
      additionalProperties: false,
    },
  },
  {
    name: "lookup_booking",
    description: "Look up a booking by ID (e.g. HB-1042): hammock, dates and total paid.",
    strict: true,
    input_schema: {
      type: "object",
      properties: { booking_id: { type: "string" } },
      required: ["booking_id"],
      additionalProperties: false,
    },
  },
  {
    name: "book_hammock",
    description: "Book a hammock for a guest. Fails if the hammock is taken on any of the nights.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        hammock_id: { type: "string", enum: HAMMOCKS.map((h) => h.id) },
        guest_name: { type: "string" },
        email: { type: "string" },
        from: { type: "string", description: "First night, YYYY-MM-DD" },
        nights: { type: "integer" },
      },
      required: ["hammock_id", "guest_name", "email", "from", "nights"],
      additionalProperties: false,
    },
  },
  {
    name: "refund_booking",
    description:
      "Propose a refund. A person on the front desk approves, changes or denies it before any money moves.",
    strict: true,
    input_schema: {
      type: "object",
      properties: {
        booking_id: { type: "string" },
        amount_eur: { type: "number" },
        reason: { type: "string" },
      },
      required: ["booking_id", "amount_eur", "reason"],
      additionalProperties: false,
    },
  },
];

export const TOOL_NAMES = TOOLS.map((t) => t.name);
