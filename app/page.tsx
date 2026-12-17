import { redirect } from "next/navigation";

// Packet features are not built yet; the status page is the only screen for now.
export default function Home() {
  redirect("/status");
}
