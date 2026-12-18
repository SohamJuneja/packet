import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { telegramConfig } from "@/lib/telegram";
import TelegramEntry from "./_TelegramEntry";

/** T11: the Telegram Mini App entry. Exists only when the Telegram env is set; a plain 404 otherwise. */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Packet in Telegram", robots: { index: false } };

export default function TelegramPage() {
  if (!telegramConfig()) notFound();
  return <TelegramEntry />;
}
