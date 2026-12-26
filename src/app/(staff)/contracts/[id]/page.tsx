import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/session";
import { getStore } from "@/lib/db";
import { autoSyncIfAwaiting, getContractForStaff } from "@/lib/services/contracts";
import { EVENT_LABELS } from "@/lib/services/audit";
import { contractDoc } from "@/lib/services/document";
import { PAYMENT_STATUS_LABELS } from "@/lib/types";
import { formatDateTime, formatLongDate, formatMoney } from "@/lib/utils";
import { Alert, ButtonLink, Card, StatusBadge } from "@/components/ui";
import { ContractDocument, PaperSheet } from "@/components/ContractDocument";
import { ContractActions } from "@/components/contracts/ContractActions";
import { AdminDeleteContract } from "@/components/contracts/AdminDeleteContract";
import { NoLongerInterestedCard, UndoNoLongerInterested } from "@/components/contracts/NoLongerInterested";
import { MarkCollectedButton } from "@/components/payments/MarkCollectedButton";
import { INSTALMENT_STATE_LABELS, PAYMENT_STATE_LABELS, paymentRow, withdrawalOf } from "@/lib/payments";
import { todayISO } from "@/lib/utils";
import { calendarLinks, hasUpcomingPayments, memberCalendarToken, staffCalendarToken } from "@/lib/services/calendar";
import { AddToCalendar } from "@/components/AddToCalendar";
import { CopyButton } from "@/components/CopyButton";

export const metadata: Metadata = { title: "Contract" };

type Signer = { name?: string; email?: string; signedAt?: string | null; signatureId?: string; statusCode?: string };

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const found = await getContractForStaff(user, (await params).id);
  if (!found) notFound();
  // If Dropbox Sign's webhook was missed, opening the contract picks up the latest status.
  const c = await autoSyncIfAwaiting(found);
  const calendar = c.status === "signed" && !c.anonymisedAt && hasUpcomingPayments(c)
    ? { staff: calendarLinks(await staffCalendarToken(user), "The Engineers Club payments"), member: calendarLinks(memberCalendarToken(c), "The Engineers Club payments").page }
    : null;
  const store = await getStore();
  const [events, emails, doc] = await Promise.all([
    store.listAuditEvents({ contractId: c.id, limit: 100 }),
    store.listEmailLog({ contractId: c.id }),
    c.anonymisedAt ? Promise.resolve(null) : contractDoc(c),
  ]);
  const pd = (c.providerData ?? {}) as { signer?: Signer; testMode?: boolean; signatureRequestId?: string };
  const awaiting = c.status === "sent" || c.status === "viewed";

  const withdrawal = withdrawalOf(c);
  const row = c.status === "signed" && !c.anonymisedAt ? paymentRow(c, todayISO()) : null;
  return (
    <div className="space-y-6">
      <div>
        <Link href="/dashboard" className="text-[14px] text-muted hover:text-ink">← Back to contracts</Link>
        <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="eyebrow">{c.reference}</p>
            <h1 className="mt-2 font-serif text-[28px] font-semibold leading-tight sm:text-[32px]">{c.customerName}</h1>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[14px] text-muted">
              <StatusBadge status={c.status} demo={c.isDemo} withdrawn={!!withdrawalOf(c)} />
              <span>{formatMoney(c.amountPaid, c.currency)} · {c.durationLabel}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {c.signedDocumentPath && (
              <ButtonLink href={`/api/contracts/${c.id}/document?kind=signed&download=1`} prefetch={false}>Download signed PDF</ButtonLink>
            )}
            {c.documentPath && (
              <ButtonLink href={`/api/contracts/${c.id}/document`} target="_blank" prefetch={false} variant="secondary">Original PDF</ButtonLink>
            )}
          </div>
        </div>
      </div>

      {withdrawal && row && (
        <div role="status" className="rounded-xl border border-line bg-white px-4 py-4 shadow-card sm:px-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 gap-3">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-600" aria-hidden>
                <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><circle cx="8" cy="8" r="6" /><path d="M4 12 12 4" /></svg>
              </span>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold leading-6">No longer interested</p>
                <p className="text-[13px] text-muted">Since {formatLongDate(withdrawal.at.slice(0, 10))} · marked by {withdrawal.byName}</p>
              </div>
            </div>
            {user.role === "admin" && <UndoNoLongerInterested id={c.id} />}
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-[14px] sm:ml-11 sm:max-w-md">
            <div className="rounded-lg bg-emerald-50 px-3 py-2 ring-1 ring-inset ring-emerald-100">
              <dt className="text-[12px] font-medium uppercase tracking-wide text-emerald-800">Kept</dt>
              <dd className="font-serif text-[20px] font-semibold tabular-nums">{formatMoney(row.totalCollected, c.currency)}</dd>
            </div>
            <div className="rounded-lg bg-zinc-50 px-3 py-2 ring-1 ring-inset ring-zinc-200">
              <dt className="text-[12px] font-medium uppercase tracking-wide text-zinc-600">Written off</dt>
              <dd className="font-serif text-[20px] font-semibold tabular-nums text-zinc-600">{formatMoney(row.writtenOff, c.currency)}</dd>
            </div>
          </dl>
          {withdrawal.reason && (
            <p className="mt-3 text-[14px] leading-6 sm:ml-11"><span className="text-muted">Reason:</span> {withdrawal.reason}</p>
          )}
        </div>
      )}

      {c.isDemo && (
        <Alert tone="warning">
          <strong>Demo contract.</strong> Signatures and emails for this contract are simulated and not legally binding.
          {awaiting && " Use “Copy signing link” and open it to try the customer signing flow."}
        </Alert>
      )}
      {c.status === "signed" && !c.signedDocumentPath && (
        <Alert>Dropbox Sign has confirmed the signature and is preparing the final PDF. It will appear here automatically.</Alert>
      )}
      {c.anonymisedAt && <Alert>Personal data for this contract was erased on {formatDateTime(c.anonymisedAt)} under the retention policy.</Alert>}

      {c.status !== "signed" && !c.anonymisedAt && (
        <Card className="p-5">
          <ContractActions id={c.id} status={c.status} provider={c.esignProvider} hasSigned={!!c.signedDocumentPath} />
          {awaiting && c.linkExpiresAt && <p className="mt-3 text-[13px] text-muted">Signing link expires {formatDateTime(c.linkExpiresAt)}.</p>}
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <h2 className="font-serif text-lg font-semibold">Details</h2>
            <dl className="mt-4 grid gap-x-6 gap-y-4 text-[14px] sm:grid-cols-2">
              <Item label="Email" value={c.customerEmail} />
              <Item label="Phone" value={c.customerPhone} />
              <Item label="Membership" value={c.endDate ? `${formatLongDate(c.startDate)} – ${formatLongDate(c.endDate)}` : `From ${formatLongDate(c.startDate)} (lifetime)`} />
              <Item label="Duration" value={c.durationLabel} />
              <Item label="Amount paid" value={formatMoney(c.amountPaid, c.currency)} />
              <Item label="Payment status" value={PAYMENT_STATUS_LABELS[c.paymentStatus]} />
              {c.paymentStatus !== "paid_in_full" && <Item label="Outstanding balance" value={formatMoney(c.outstandingBalance, c.currency)} />}
              {c.paymentSchedule && <Item label="Payment schedule" value={c.paymentSchedule} />}
              <Item label="Created by" value={c.createdByName ?? "—"} />
              <Item label="Template" value={`Version ${c.templateVersion ?? "?"}`} />
              {c.fieldValues.membership_tier && <Item label="Membership tier" value={c.fieldValues.membership_tier} />}
            </dl>
          </Card>

          {c.status === "signed" && !c.anonymisedAt && (() => {
            const r = paymentRow(c, todayISO());
            return (
              <Card className="p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h2 className="font-serif text-lg font-semibold">Payment</h2>
                  <span className={r.state === "overdue" ? "text-[13px] font-semibold text-red-800" : "text-[13px] font-medium text-muted"}>
                    {r.state === "overdue" ? `Overdue by ${r.daysOverdue} day${r.daysOverdue === 1 ? "" : "s"}` : PAYMENT_STATE_LABELS[r.state]}
                  </span>
                </div>
                <dl className="mt-4 grid gap-x-6 gap-y-4 text-[14px] sm:grid-cols-3">
                  <Item label="Collected at signing" value={`${formatMoney(r.collectedAtSigning, c.currency)} on ${formatLongDate(r.collectedOn)}`} />
                  <Item label="Total collected" value={formatMoney(r.totalCollected, c.currency)} />
                  {r.withdrawal
                    ? <Item label="Written off" value={r.writtenOff > 0 ? formatMoney(r.writtenOff, c.currency) : "Nothing"} />
                    : <Item label="Still to collect" value={r.outstanding > 0 ? formatMoney(r.outstanding, c.currency) : "Nothing"} />}
                </dl>
                {r.plan.length > 0 && (
                  <div className="mt-5 overflow-hidden rounded-xl border border-line">
                    <table className="w-full text-left text-[14px]">
                      <thead className="bg-paper/60 text-[12px] uppercase tracking-wide text-muted">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">{r.plan.length > 1 ? "Instalment" : "Balance"}</th>
                          <th className="px-4 py-2.5 font-medium">Due</th>
                          <th className="px-4 py-2.5 font-medium">Status</th>
                          <th className="px-4 py-2.5"><span className="sr-only">Action</span></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {r.plan.map((it, i) => (
                          <tr key={it.id} className={it.state === "written_off" ? "bg-zinc-50/60 text-muted" : undefined}>
                            <td className="px-4 py-3 tabular-nums">
                              <span className={it.state === "written_off" ? "font-medium line-through decoration-zinc-400" : "font-medium"}>{formatMoney(it.amount, c.currency)}</span>
                              {r.plan.length > 1 && <span className="ml-2 text-[12.5px] text-muted">{i + 1} of {r.plan.length}</span>}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">{it.dueDate ? formatLongDate(it.dueDate) : <span className="text-muted">No date</span>}</td>
                            <td className={it.state === "overdue" ? "px-4 py-3 font-medium text-red-800" : it.state === "collected" ? "px-4 py-3 text-emerald-800" : "px-4 py-3 text-muted"}>
                              {it.state === "overdue" ? `Overdue · ${it.daysOverdue} day${it.daysOverdue === 1 ? "" : "s"}` : it.state === "collected" && it.collectedAt ? `Collected ${formatLongDate(it.collectedAt.slice(0, 10))}` : INSTALMENT_STATE_LABELS[it.state]}
                            </td>
                            <td className="px-4 py-3 text-right">
                              {it.state !== "written_off" && <MarkCollectedButton id={c.id} instalmentId={it.id} amount={formatMoney(it.amount, c.currency)} collected={!!it.collectedAt} canUndo={user.role === "admin"} compact />}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {calendar && (
                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
                    <span className="mr-1 text-[13px] text-muted">Payment dates:</span>
                    <AddToCalendar links={calendar.staff} label="Add to my calendar" align="left" />
                    <CopyButton value={calendar.member} label="Copy member's calendar link" />
                  </div>
                )}
              </Card>
            );
          })()}

          {(c.status === "signed" || c.consentAt) && (
            <Card className="p-5 sm:p-6">
              <h2 className="font-serif text-lg font-semibold">Signing evidence</h2>
              <dl className="mt-4 grid gap-x-6 gap-y-4 text-[14px] sm:grid-cols-2">
                <Item label="Provider" value={c.esignProvider === "dropbox_sign" ? `Dropbox Sign${pd.testMode ? " (test mode — not binding)" : ""}` : "Simulated (demo)"} />
                {pd.signatureRequestId && <Item label="Provider request ID" value={pd.signatureRequestId} mono />}
                {pd.signer?.name && <Item label="Signer" value={`${pd.signer.name} <${pd.signer.email}>`} />}
                <Item label="E-sign consent" value={formatDateTime(c.consentAt)} />
                <Item label="Signed at" value={formatDateTime(c.signedAt)} />
                <Item label="Confirmation emailed" value={formatDateTime(c.confirmationSentAt)} />
                <Item label="Original document SHA-256" value={c.documentSha256 ?? "—"} mono wide />
                {c.signedDocumentSha256 && <Item label="Signed document SHA-256" value={c.signedDocumentSha256} mono wide />}
              </dl>
              {c.esignProvider === "dropbox_sign" && c.status === "signed" && (
                <p className="mt-4 text-[13px] text-muted">The signed PDF includes Dropbox Sign&apos;s audit trail (signer identity, IP addresses and timestamps).</p>
              )}
            </Card>
          )}

          {doc && (
            <Card className="overflow-hidden">
              <details>
                <summary className="cursor-pointer select-none px-5 py-4 font-serif text-lg font-semibold sm:px-6">Contract as the customer sees it</summary>
                <div className="border-t border-line">
                  <PaperSheet>
                    <ContractDocument doc={doc} />
                  </PaperSheet>
                </div>
              </details>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <h2 className="font-serif text-lg font-semibold">Activity</h2>
            <ol className="mt-4 space-y-4">
              {events.map((e) => (
                <li key={e.id} className="relative pl-5 text-[14px]">
                  <span className="absolute left-0 top-2 size-2 rounded-full bg-bronze-light" aria-hidden />
                  <p className="font-medium leading-5">{EVENT_LABELS[e.event] ?? e.event}</p>
                  <p className="text-[12.5px] text-muted">
                    {formatDateTime(e.createdAt)} · {e.actorType === "staff" ? e.actorLabel : e.actorType === "customer" ? "Customer" : e.actorType === "provider" ? e.actorLabel : "System"}
                    {e.event === "provider.event" && ` · ${String(e.details.eventType)}`}
                  </p>
                  {e.event === "contract.withdrawn" && typeof e.details.amountKept === "number" && (
                    <p className="text-[12.5px] text-muted">
                      Kept {formatMoney(e.details.amountKept, c.currency)} · written off {formatMoney(Number(e.details.amountWrittenOff ?? 0), c.currency)}
                      {e.details.reason ? ` · “${String(e.details.reason)}”` : ""}
                    </p>
                  )}
                  {e.event === "contract.fx_rate_recorded" && (
                    <p className="text-[12.5px] text-muted">{String(e.details.rate)} on {String(e.details.rateDate)} (signing date) · {String(e.details.source)}</p>
                  )}
                </li>
              ))}
              {events.length === 0 && <li className="text-[14px] text-muted">No activity yet.</li>}
            </ol>
          </Card>
          <Card className="p-5 sm:p-6">
            <h2 className="font-serif text-lg font-semibold">Emails</h2>
            <ul className="mt-4 space-y-3 text-[14px]">
              {emails.map((m) => (
                <li key={m.id}>
                  <p className="font-medium leading-5">{m.subject}</p>
                  <p className="text-[12.5px] text-muted">
                    To {m.to} · {formatDateTime(m.createdAt)}
                    {m.simulated && <span className="ml-1 font-semibold text-red-800">· simulated, not sent</span>}
                  </p>
                </li>
              ))}
              {emails.length === 0 && <li className="text-muted">No emails yet.</li>}
            </ul>
          </Card>
          {user.role === "admin" && row && !withdrawal && (
            <NoLongerInterestedCard
              id={c.id}
              kept={formatMoney(row.totalCollected, c.currency)}
              writtenOff={row.outstanding > 0 ? formatMoney(row.outstanding, c.currency) : null}
            />
          )}
          {user.role === "admin" && <AdminDeleteContract id={c.id} reference={c.reference} status={c.status} />}
        </div>
      </div>
    </div>
  );
}

function Item({ label, value, mono, wide }: { label: string; value: string; mono?: boolean; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-[12.5px] uppercase tracking-wide text-muted">{label}</dt>
      <dd className={mono ? "mt-0.5 break-all font-mono text-[12.5px]" : "mt-0.5 break-words"}>{value}</dd>
    </div>
  );
}
