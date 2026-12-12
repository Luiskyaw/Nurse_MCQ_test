import AdminShell from "./AdminShell";
import Dashboard from "./Dashboard";

export const dynamic = "force-dynamic";

export default function AdminHome() {
  return (
    <AdminShell active="/admin">
      <Dashboard />
    </AdminShell>
  );
}
