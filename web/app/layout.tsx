import type { Metadata } from 'next';
import Shell from '@/components/shell';
import './globals.css';
export const metadata: Metadata = {
  title: { default: 'Business overview · Shloop', template: '%s · Shloop' },
  description: 'Kabus Travel Wear merchant dashboard for buyer questions, store improvements and A/B tests.',
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-MY">
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
