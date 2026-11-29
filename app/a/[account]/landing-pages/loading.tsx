import { LoadingState } from "@/components/ui/loading-state";
import { ManagementSection } from "./_components/presentation";

export default function LoadingLandingPages() {
  return <ManagementSection><LoadingState label="Carregando Landing Pages…" /></ManagementSection>;
}
