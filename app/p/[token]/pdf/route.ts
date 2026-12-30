import { errorReason } from "@/lib/errors";
import { renderProposalPdf } from "@/lib/proposal-pdf";
import { loadSharedProposal } from "@/lib/share";

// Names the download after the proposal. Header text must be plain ASCII, so the
// real name is sent encoded, with a simplified one for old browsers.
function attachment(title: string) {
  const clean = title.toWellFormed().replace(/[\p{Cc}\\/:*?"<>|]+/gu, " ").replace(/\s+/g, " ").trim();
  const name = `${Array.from(clean).slice(0, 100).join("").trim() || "Proposal"}.pdf`;
  const ascii = name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^ -~]/g, "_");
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

// Public, with the same access check as the client page.
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const document = await loadSharedProposal((await params).token);
    if (!document) return new Response("Not found", { status: 404, headers });

    const pdf = await renderProposalPdf(document);
    return new Response(new Uint8Array(pdf), {
      headers: {
        ...headers,
        "Content-Type": "application/pdf",
        "Content-Disposition": attachment(document.title),
      },
    });
  } catch (error) {
    console.error(`Creating a proposal PDF failed: ${errorReason(error)}`);
    return new Response("The PDF could not be created. Please go back and try again.", { status: 500, headers });
  }
}
