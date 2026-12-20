'use client';

import { CabinetShell } from '@/components/cabinet/shell';

export default function CabinetLayout({ children }: { children: React.ReactNode }) {
  return <CabinetShell>{children}</CabinetShell>;
}
