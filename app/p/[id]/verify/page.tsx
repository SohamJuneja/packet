import type { Metadata } from "next";
import VerifySplit from "./_Verify";

export const metadata: Metadata = { title: "Check the split was fair" };

export default function Page() {
  return <VerifySplit />;
}
