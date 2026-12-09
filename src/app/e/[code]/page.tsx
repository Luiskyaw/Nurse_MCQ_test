import { notFound } from "next/navigation";
import { getExamByCode } from "@/lib/exam";
import EnterForm from "./EnterForm";

export const dynamic = "force-dynamic";

export default async function ExamEntry({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const exam = await getExamByCode(code);
  if (!exam) notFound();

  return (
    <main className="center-screen">
      <div className="center-box">
        <EnterForm
          code={exam.code}
          title={exam.title}
          requireAccessCode={exam.require_access_code}
        />
      </div>
    </main>
  );
}
