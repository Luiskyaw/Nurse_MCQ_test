import AdminShell from "../AdminShell";
import MonitorPanel from "./MonitorPanel";

export const dynamic = "force-dynamic";

export default function MonitorPage() {
  return (
    <AdminShell active="/admin/monitor">
      <MonitorPanel />
    </AdminShell>
  );
}
