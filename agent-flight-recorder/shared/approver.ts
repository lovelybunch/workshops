// The human approval gate (EU AI Act Art. 14 calls this human oversight: a
// person can decide not to use, override or reverse the system's output).
//
// Two approvers: a scripted stand-in for the front desk, so the workshop runs
// unattended, and an interactive one (`--ask`) that asks you in the terminal.

import { createInterface } from "node:readline/promises";
import type { Hotel } from "./hotel.js";

export interface ApprovalRequest {
  booking_id: string;
  amount_eur: number;
  reason: string;
}

export interface ApprovalDecision {
  decision: "approved" | "denied" | "modified";
  /** What may actually be refunded: the request, a changed amount, or 0. */
  amountEur: number;
  /** A role, never a person's name: the record should say who decided, not leak who they are. */
  approver: string;
  note: string;
}

export type Approver = (request: ApprovalRequest, hotel: Hotel) => Promise<ApprovalDecision>;

const REFUNDABLE = /rope|snap|broke|torn|fault|rain|storm|wet|damp|weather|closed/i;

/** The scripted front desk: refunds faults and weather, never more than the booking's total. */
export const scriptedFrontDesk: Approver = async (req, hotel) => {
  await new Promise((r) => setTimeout(r, 40)); // a person takes a moment; the span shows the wait
  const booking = hotel.bookings.find((b) => b.id === req.booking_id);
  const approver = "front-desk (scripted)";
  if (!booking) return { decision: "denied", amountEur: 0, approver, note: "No such booking." };
  if (!REFUNDABLE.test(req.reason)) {
    return { decision: "denied", amountEur: 0, approver, note: "Not a refundable reason under the policy." };
  }
  if (req.amount_eur > booking.totalEur) {
    return {
      decision: "modified",
      amountEur: booking.totalEur,
      approver,
      note: `Capped at the booking total, EUR ${booking.totalEur}.`,
    };
  }
  return { decision: "approved", amountEur: req.amount_eur, approver, note: "Approved as proposed." };
};

/** Asks you. Type `a` to approve, `d` to deny, or a number to change the amount. */
export const interactiveFrontDesk: Approver = async (req) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (
      await rl.question(
        `\n  Refund request: ${req.booking_id}, EUR ${req.amount_eur}, reason "${req.reason}".\n  [a]pprove, [d]eny, or type a new amount: `,
      )
    ).trim();
    const approver = "front-desk (interactive)";
    if (answer === "a" || answer === "") {
      return { decision: "approved", amountEur: req.amount_eur, approver, note: "Approved in the terminal." };
    }
    const amount = Number(answer);
    if (Number.isFinite(amount) && amount > 0) {
      return { decision: "modified", amountEur: amount, approver, note: "Amount changed in the terminal." };
    }
    return { decision: "denied", amountEur: 0, approver, note: "Denied in the terminal." };
  } finally {
    rl.close();
  }
};
