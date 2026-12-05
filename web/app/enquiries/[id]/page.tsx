import { EnquiryDetail } from '@/components/enquiries';
export const metadata = { title: 'Buyer question details' };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ topic?: string; item?: string }>;
}) {
  const [{ id }, { topic, item }] = await Promise.all([params, searchParams]);
  return <EnquiryDetail id={id} topic={topic} item={item} />;
}
