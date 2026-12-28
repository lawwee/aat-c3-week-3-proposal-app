import { requireUser } from "@/lib/auth";

export default async function Home() {
  await requireUser();
  return (
    <main>
      <h1>Koya Talent Proposals</h1>
    </main>
  );
}
