import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'GPT Think AI para Bitrix24',
  description: 'Atendentes de IA do GPTMaker integrados ao Bitrix24',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="pt-BR" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
