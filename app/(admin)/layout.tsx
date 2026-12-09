import { AdminShell } from '@/components/shell/admin-shell';

export default function AdminWorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <AdminShell>{children}</AdminShell>;
}
