import AdminShell from "../AdminShell";
import QuestionsPanel from "./QuestionsPanel";

export const dynamic = "force-dynamic";

export default function QuestionsPage() {
  return (
    <AdminShell active="/admin/questions">
      <QuestionsPanel />
    </AdminShell>
  );
}
