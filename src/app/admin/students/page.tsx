import AdminShell from "../AdminShell";
import StudentsPanel from "./StudentsPanel";

export const dynamic = "force-dynamic";

export default function StudentsPage() {
  return (
    <AdminShell active="/admin/students">
      <StudentsPanel />
    </AdminShell>
  );
}
