import { notFound } from "next/navigation";
import { getExamByCode } from "@/lib/exam";
import ExamRunner from "./ExamRunner";

export const dynamic = "force-dynamic";

export default async function ExamPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const exam = await getExamByCode(code);
  if (!exam) notFound();
  return <ExamRunner code={exam.code} />;
}
