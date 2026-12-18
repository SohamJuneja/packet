import type { Metadata } from "next";
import RestorePocket from "./_Restore";

export const metadata: Metadata = {
  title: "Restore your pocket",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function Page() {
  return <RestorePocket />;
}
