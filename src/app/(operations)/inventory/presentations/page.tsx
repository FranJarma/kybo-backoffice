import { requireCatalogPage } from "@/lib/page-access";
import { getDb } from "@/db/client";
import { getPresentationWorkspace } from "@/modules/catalog/presentation-groups";
import { PresentationGroups } from "@/components/catalog/presentation-groups";
export default async function Page() {
  const actor = await requireCatalogPage();
  const initial = await getPresentationWorkspace(await getDb(), actor);
  return <PresentationGroups initial={initial} />;
}
