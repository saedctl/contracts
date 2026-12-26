import { json, readJson, staffRoute } from "@/lib/api";
import { requestMeta } from "@/lib/request";
import { getContractForStaff, setNoLongerInterested } from "@/lib/services/contracts";

type Ctx = { params: Promise<{ id: string }> };

/** Marks (or unmarks) a signed contract's member as no longer interested. Administrators only. */
export const POST = staffRoute<Ctx>(async (req, user, { params }) => {
  if (user.role !== "admin") return json({ error: "Only administrators can do this." }, 403);
  const c = await getContractForStaff(user, (await params).id);
  if (!c) return json({ error: "Contract not found." }, 404);
  const body = (await readJson(req, 2000)) as { withdrawn?: unknown; reason?: unknown };
  await setNoLongerInterested(user, c, body.withdrawn !== false, typeof body.reason === "string" ? body.reason : null, await requestMeta());
  return json({ ok: true });
});
