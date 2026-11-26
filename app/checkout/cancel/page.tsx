import Link from "next/link";
import type { Metadata } from "next";
import "../../legal.css";

export const metadata: Metadata = {
  title: "Checkout cancelled · NuWrrrld Financial",
  description: "You left NuWrrrld Financial checkout before completing it.",
  robots: { index: false, follow: false },
};

export default function CheckoutCancel() {
  return (
    <div className="nwf-legal">
      <div className="legal-topbar">
        <Link className="brand" href="/">
          <span className="brand-mark" aria-hidden="true">NWF</span>
          <span>NuWrrrld Financial</span>
        </Link>
      </div>

      <main className="legal-wrap">
        <h1>Checkout cancelled</h1>
        <p>You left checkout before completing it. Your plan has not changed.</p>
        <p>
          <Link href="/pricing">Back to pricing</Link> · <Link href="/dashboard">Dashboard</Link>
        </p>
      </main>
    </div>
  );
}
