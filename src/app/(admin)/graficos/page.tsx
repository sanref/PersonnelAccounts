import { getChartsData } from "@/lib/queries";
import { currentPeriodISO } from "@/lib/format";
import { ChartsClient } from "@/components/charts-client";

export default async function GraficosPage() {
  const data = await getChartsData(currentPeriodISO());
  return <ChartsClient data={data} />;
}
