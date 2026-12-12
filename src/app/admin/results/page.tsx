import AdminShell from "../AdminShell";
import ResultsPanel from "./ResultsPanel";

export const dynamic = "force-dynamic";

export default function ResultsPage() {
  return (
    <AdminShell active="/admin/results">
      <ResultsPanel />
    </AdminShell>
  );
}
