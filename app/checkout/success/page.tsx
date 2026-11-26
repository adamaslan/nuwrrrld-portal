import Link from "next/link";
import type { Metadata } from "next";
import "../../legal.css";

export const metadata: Metadata = {
  title: "Checkout complete · NuWrrrld Financial",
  description: "Your NuWrrrld Financial checkout was submitted.",
  robots: { index: false, follow: false },
};

export default function CheckoutSuccess() {
  return (
    <div className="nwf-legal">
      <div className="legal-topbar">
        <Link className="brand" href="/">
          <span className="brand-mark" aria-hidden="true">NWF</span>
          <span>NuWrrrld Financial</span>
        </Link>
      </div>

      <main className="legal-wrap">
        <h1>Thanks, your checkout was submitted</h1>
        <p>
          Stripe has received your checkout. Your plan updates in your account once Stripe
          confirms the payment, which can take a short moment.
        </p>
        <p>
          <Link href="/dashboard">Go to your dashboard</Link>
        </p>
      </main>
    </div>
  );
}
