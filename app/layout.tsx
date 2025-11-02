import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Couple Messenger',
  description: 'Private messenger for two people built with WebRTC and PeerJS'
};

export default function RootLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
