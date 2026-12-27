import { redirect } from 'next/navigation';

/** «Финансы» lives at /teacher/payments (technical addresses stay); this one keeps the query. */
export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) for (const x of [v].flat()) if (x !== undefined) q.append(k, x);
  const s = q.toString();
  redirect(`/teacher/payments${s ? `?${s}` : ''}`);
}
