import './report.css';

export const metadata = {
  title: 'Release Trace · Solana release verification',
  description: 'Rehearse a Solana change against the same workflows and inspect the measured results.',
};

export default function Layout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
