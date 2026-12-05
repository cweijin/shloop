import { ExperimentDetail } from '@/components/experiments';
export const metadata = { title: 'A/B test detail' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ExperimentDetail id={(await params).id} />;
}
