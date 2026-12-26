import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import Script from 'next/script';
import './globals.css';

const inter = Inter({ subsets: ['latin', 'cyrillic'], variable: '--font-inter', display: 'swap' });

export const metadata: Metadata = {
  title: 'English Learning App',
  description: 'Your personal English assistant between lessons',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f8fa' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0b0f' },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        {/* Avoid a light flash before settings load: follow the system until the student's theme is known. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var th='auto';if(location.pathname.indexOf('/admin')===0||location.pathname.indexOf('/teacher')===0){var tp=location.pathname.indexOf('/teacher')===0;th=localStorage.getItem('ela:admin:theme')||(tp?'dark':'auto');if(tp)document.documentElement.classList.add('lumy')}else{var s=JSON.parse(localStorage.getItem('ela:demo:v1')||'null');var me=s&&s.students&&s.students.filter(function(x){return x.id===s.currentStudentId})[0];th=me&&me.settings.theme||'auto'}if(th==='dark'||(th==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches))document.documentElement.classList.add('dark')}catch(e){}`,
          }}
        />
      </head>
      <body className="font-sans">
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="beforeInteractive" />
        {children}
      </body>
    </html>
  );
}
