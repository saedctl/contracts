"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert, Button, Card, Spinner } from "@/components/ui";

async function post(id: string, body: object) {
  const res = await fetch(`/api/contracts/${id}/withdrawal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
}

/** Administrator control: mark a signed member as no longer interested (keeps money collected). */
export function NoLongerInterestedCard({ id, kept, writtenOff }: { id: string; kept: string; writtenOff: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await post(id, { withdrawn: true, reason });
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Card className="p-5 sm:p-6">
      <h2 className="font-serif text-lg font-semibold">No longer interested</h2>
      <p className="mt-1 text-[14px] text-muted">For a member who doesn&apos;t want to go ahead. The {kept} already collected stays recorded as collected{writtenOff ? `; the remaining ${writtenOff} is written off and stops showing as to collect or overdue` : ""}. The signed agreement isn&apos;t changed, and you can undo this.</p>
      {!open ? (
        <Button variant="secondary" className="mt-4" onClick={() => setOpen(true)}>Mark as no longer interested…</Button>
      ) : (
        <div className="mt-4 space-y-3">
          <label htmlFor="withdrawal-reason" className="block text-[14px] font-medium">Reason <span className="font-normal text-muted">(optional, internal)</span></label>
          <textarea id="withdrawal-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} className="field-input" placeholder="e.g. Decided not to continue after the cooling-off period; deposit non-refundable." />
          {error && <Alert tone="error">{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={confirm} disabled={busy}>{busy && <Spinner />}Confirm</Button>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Undo button shown in the "no longer interested" notice (administrators only). */
export function UndoNoLongerInterested({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        className="px-3 py-1.5 text-[13.5px]"
        disabled={busy}
        onClick={async () => {
          if (!window.confirm("Undo? Their remaining instalments will show as to collect (and overdue, if past their dates) again.")) return;
          setBusy(true);
          setError(null);
          try {
            await post(id, { withdrawn: false });
            router.refresh();
          } catch (e) {
            setError((e as Error).message);
            setBusy(false);
          }
        }}
      >
        {busy && <Spinner />}Undo
      </Button>
      {error && <span className="text-[12.5px] text-red-800">{error}</span>}
    </span>
  );
}
