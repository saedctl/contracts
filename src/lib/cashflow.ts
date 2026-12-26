// Month-by-month cash view of signed contracts: what was collected when, and what is due when.
// Pure (usable on server and client).

import { REPORTING_CURRENCY, fxOf, toReporting, type FxRates } from "./fx";
import { planOf } from "./payments";
import type { Contract, Currency } from "./types";

export interface CashEvent {
  contractId: string;
  customerName: string;
  reference: string;
  currency: Currency;
  amount: number;
  /** Collection date for collected money, due date for money still owed. YYYY-MM-DD */
  date: string;
  /** "Upfront payment", "Instalment 2 of 3" or "Balance". */
  label: string;
  state: "collected" | "due" | "overdue";
  /** Set for amounts still owed, so they can be marked collected. */
  instalmentId?: string;
  /** For contracts in another currency: the contract amount and the remembered rate used. */
  original?: { amount: number; currency: Currency; rate: number; rateDate: string };
}

export interface MonthBucket {
  key: string; // YYYY-MM
  label: string; // "Nov"
  longLabel: string; // "November 2026"
  collected: number;
  scheduled: number; // still owed, due this month or later (current/future months)
  overdue: number; // still owed, due before today
  isCurrent: boolean;
  isFuture: boolean;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function monthKey(iso: string) {
  return iso.slice(0, 7);
}

export function addMonths(key: string, n: number): string {
  const [y, m] = key.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function monthName(key: string, long = true): string {
  const [y, m] = key.split("-").map(Number);
  return long ? `${MONTHS[m - 1]} ${y}` : MONTHS[m - 1].slice(0, 3);
}

/**
 * Every payment of every signed contract, as dated events in GBP. Contracts in another currency
 * are converted at the rate remembered for the day they were signed; one whose rate hasn't been
 * recorded yet keeps its own currency (so it is left out of GBP totals rather than guessed).
 */
export function cashEvents(contracts: Contract[], today: string, rates: FxRates = {}): CashEvent[] {
  const events: CashEvent[] = [];
  for (const c of contracts) {
    if (c.status !== "signed" || c.anonymisedAt) continue;
    const fx = fxOf(c, rates);
    const reportable = c.currency === REPORTING_CURRENCY || !!fx;
    const base = { contractId: c.id, customerName: c.customerName, reference: c.reference, currency: reportable ? REPORTING_CURRENCY : c.currency };
    const push = (e: Omit<CashEvent, keyof typeof base | "original">) =>
      events.push({
        ...base,
        ...e,
        amount: reportable ? toReporting(e.amount, c, rates)! : e.amount,
        ...(fx ? { original: { amount: e.amount, currency: c.currency, rate: fx.rate, rateDate: fx.rateDate } } : {}),
      });
    if (c.amountPaid > 0) {
      push({ amount: c.amountPaid, date: c.amountPaidOn ?? c.createdAt.slice(0, 10), label: "Upfront payment", state: "collected" });
    }
    const plan = planOf(c, today);
    plan.forEach((it, i) => {
      const label = plan.length > 1 ? `Instalment ${i + 1} of ${plan.length}` : "Balance";
      if (it.collectedAt) {
        push({ amount: it.amount, date: it.collectedAt.slice(0, 10), label, state: "collected" });
      } else if (it.dueDate && it.state !== "written_off") {
        push({ amount: it.amount, date: it.dueDate, label, state: it.state === "overdue" ? "overdue" : "due", instalmentId: it.id });
      }
    });
  }
  return events;
}

/** Contracts in another currency: how many are converted to GBP, and how many still await a rate. */
export function conversionNote(contracts: Contract[], rates: FxRates) {
  const foreign = contracts.filter((c) => c.status === "signed" && !c.anonymisedAt && c.currency !== REPORTING_CURRENCY);
  const converted = foreign.filter((c) => fxOf(c, rates));
  return { converted: converted.length, pending: foreign.length - converted.length, currencies: [...new Set(foreign.map((c) => c.currency))] };
}

/** Buckets from `back` months ago to `forward` months ahead of the current month. */
export function monthlySeries(events: CashEvent[], today: string, currency: Currency, back = 5, forward = 6): MonthBucket[] {
  const current = monthKey(today);
  const buckets: MonthBucket[] = [];
  for (let i = -back; i <= forward; i++) {
    const key = addMonths(current, i);
    buckets.push({ key, label: monthName(key, false), longLabel: monthName(key), collected: 0, scheduled: 0, overdue: 0, isCurrent: i === 0, isFuture: i > 0 });
  }
  const byKey = new Map(buckets.map((b) => [b.key, b]));
  for (const e of events) {
    if (e.currency !== currency) continue;
    const b = byKey.get(monthKey(e.date));
    if (!b) continue;
    if (e.state === "collected") b.collected += e.amount;
    else if (e.state === "overdue") b.overdue += e.amount;
    else b.scheduled += e.amount;
  }
  return buckets;
}

export interface MonthSummary {
  key: string;
  total: number;
  count: number;
  events: CashEvent[];
}

export function summarise(events: CashEvent[], key: string, states: CashEvent["state"][], currency: Currency): MonthSummary {
  const list = events
    .filter((e) => e.currency === currency && monthKey(e.date) === key && states.includes(e.state))
    .sort((a, b) => a.date.localeCompare(b.date));
  return { key, total: list.reduce((s, e) => s + e.amount, 0), count: list.length, events: list };
}

/** Money due (not yet collected) across `months` consecutive months starting at `fromKey`. */
export function summariseRange(events: CashEvent[], fromKey: string, months: number, currency: Currency) {
  const keys = Array.from({ length: months }, (_, i) => addMonths(fromKey, i));
  const perMonth = keys.map((k) => summarise(events, k, ["due"], currency));
  const list = perMonth.flatMap((m) => m.events);
  return { keys, perMonth, total: list.reduce((t, e) => t + e.amount, 0), count: list.length, events: list };
}

/**
 * Options for the "To collect" period: each of the next six months, or a rolling 3/6 months.
 * The value is what goes in the URL (?collect=).
 */
export function collectOptions(today: string) {
  const current = monthKey(today);
  const single = Array.from({ length: 6 }, (_, i) => ({ value: String(i + 1), label: monthName(addMonths(current, i + 1)) }));
  return [...single, { value: "next3", label: "Next 3 months" }, { value: "next6", label: "Next 6 months" }];
}

/** Resolves ?collect= to a start month and length. Defaults to next month. */
export function resolveCollect(value: string | undefined, today: string): { value: string; from: string; months: number } {
  const current = monthKey(today);
  if (value === "next3") return { value, from: addMonths(current, 1), months: 3 };
  if (value === "next6") return { value, from: addMonths(current, 1), months: 6 };
  const n = Number(value);
  const ahead = Number.isInteger(n) && n >= 1 && n <= 6 ? n : 1;
  return { value: String(ahead), from: addMonths(current, ahead), months: 1 };
}
