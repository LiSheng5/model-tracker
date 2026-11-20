import "./globals.css";
import Header from "../components/Header";

export const metadata = {
  title: "Model Tracker",
  description: "大模型发布动态时间线",
};

export default function RootLayout({ children }) {
  return (
    <html lang="zh-CN">
      <body>
        <Header />
        <main className="container">{children}</main>
      </body>
    </html>
  );
}
