import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { errorReason } from "@/lib/errors";
import { listVersion, loadProposalVersion } from "@/lib/version";

// Open pages ask this every few seconds: the version of one proposal, or of the
// list when no id is given.
export async function GET(request: Request) {
  await requireUser();
  const id = new URL(request.url).searchParams.get("proposal");
  const headers = { "Cache-Control": "no-store" };
  if (id !== null && !z.guid().safeParse(id).success) return Response.json({ version: null }, { status: 404, headers });
  try {
    const version = id === null ? await listVersion() : await loadProposalVersion(id);
    return Response.json({ version }, { status: version === null ? 404 : 200, headers });
  } catch (error) {
    console.error(`Checking for updates failed: ${errorReason(error)}`);
    return Response.json({ version: null }, { status: 503, headers });
  }
}
