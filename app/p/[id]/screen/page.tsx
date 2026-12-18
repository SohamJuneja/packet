import type { Metadata } from "next";
import BigScreen from "./_Screen";

export const metadata: Metadata = {
  title: "Packet on the big screen",
  robots: { index: false, follow: false },
};

export default function Page() {
  return <BigScreen />;
}
