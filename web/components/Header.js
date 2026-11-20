import Link from "next/link";

export default function Header() {
  return (
    <header className="site-header">
      <div className="container">
        <Link href="/" className="site-name">
          Model Tracker
        </Link>
        <nav className="section-tabs">
          <Link href="/" className="section-tab active">
            大模型
          </Link>
        </nav>
      </div>
    </header>
  );
}
