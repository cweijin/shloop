import { ProductDetail } from '@/components/products';
export const metadata = { title: 'Product details' };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ProductDetail id={(await params).id} />;
}
