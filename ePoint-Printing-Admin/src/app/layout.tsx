import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ePoint Smart Print Portal – Trial Admin',
  description: '15-Day Printing Shop Testing Management System for ePoint Smart Print Portal',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
