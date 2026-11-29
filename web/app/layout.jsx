import './report.css';

export const metadata = {
  title: 'Change Impact Lab',
  description: 'Execution evidence for proposed Solana changes.',
};

export default function Layout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
