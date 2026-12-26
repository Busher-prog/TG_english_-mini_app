import { redirect } from 'next/navigation';

/** «Материалы» opens on its first tab; lessons, cards and assignments keep their own addresses. */
export default function MaterialsPage() {
  redirect('/teacher/lessons');
}
