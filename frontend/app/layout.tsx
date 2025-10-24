import "./globals.css";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <title>CipherCanvas - 密码画布</title>
      </head>
      <body>{children}</body>
    </html>
  );
}



