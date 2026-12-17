import { notFound } from "next/navigation";

import { MaterialsManager } from "@/features/documents/components/MaterialsManager";
import { listDocuments } from "@/features/documents/services/documents";
import { getDb, requireUser } from "@/features/documents/server/deps";
import { documentIdSchema } from "@/features/documents/schemas/document";
import { getStudySpace } from "@/features/study-spaces/services/studySpaces";
import { serverEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

export default async function MaterialsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const parsedId = documentIdSchema.safeParse(id);
  if (!parsedId.success) notFound();

  const db = await getDb();
  const space = await getStudySpace(db, parsedId.data);
  if (!space.ok) notFound();

  const documents = await listDocuments(db, user.id, parsedId.data);
  if (!documents.ok) notFound();

  return (
    <section aria-labelledby="materials-heading" className="space-y-6">
      <div>
        <p className="text-sm font-medium uppercase tracking-[0.2em] text-sky-600">Materials</p>
        <h1 id="materials-heading" className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          {space.value.name}
        </h1>
      </div>
      <MaterialsManager
        studySpaceId={parsedId.data}
        initialDocuments={documents.value}
        maxUploadMb={serverEnv.MAX_UPLOAD_SIZE_MB}
      />
    </section>
  );
}
