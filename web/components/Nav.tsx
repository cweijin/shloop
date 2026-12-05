import Link from 'next/link';

const pages = [
  ['/', 'Overview'], ['/topics', 'Topics'], ['/suggestions', 'Suggestions'],
  ['/experiments', 'Experiments'], ['/products', 'Products'], ['/events', 'Events'],
];

export function Nav() {
  return <nav aria-label="Dashboard">{pages.map(([href, name]) =>
    <Link key={href} href={href}>{name}</Link>)}</nav>;
}
