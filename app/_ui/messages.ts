/** Friendly words for the API's stable error codes. The UI branches on codes, never on these strings. */
export const MESSAGES: Record<string, string> = {
  invalid_request: "Something went wrong sending that. Please try again.",
  invalid_input: "Please check the form.",
  invalid_name: "Please tell us your first name.",
  node_unavailable: "The Fiber node is not answering right now. Nothing was spent; try again in a moment.",
  not_found: "We couldn't find that packet. Check the link?",
  not_owner: "Only the person who made this packet can do that.",
  not_awaiting_funding: "This packet is no longer waiting for money.",
  over_demo_limit: "That's more than the demo wallet can send. Pay the invoice from your own Fiber wallet instead.",
  already_paid: "The demo wallet has already paid this packet.",
  not_live: "This packet hasn't been filled yet. Try again in a moment.",
  expired: "This packet has expired.",
  all_opened: "Every envelope in this packet has found its owner.",
  already_claimed: "You already opened this one.",
  no_pocket: "Your pocket is empty. Open a packet first!",
  invalid_amount: "Enter an amount in CKB, like 1.5.",
  invalid_invoice: "That doesn't look like a Fiber invoice.",
  wrong_currency: "That invoice is not for CKB testnet (it must start with fibt).",
  missing_amount: "That invoice has no amount. Ask for one with an amount.",
  zero_amount: "That invoice is for 0 CKB.",
  invoice_already_used: "That invoice has already been used for a cash-out. Make a fresh one.",
  insufficient_balance: "That's more than you have in your pocket.",
  cashout_pending: "Your last cash-out is still on its way. Give it a second.",
  no_route: "Fiber can't find a route to that invoice right now. Nothing was spent. Your node needs a channel to our hub.",
  invalid_link: "That pocket link doesn't work. Check you copied all of it.",
  network: "We couldn't reach Packet. Check your connection and try again.",
  not_owner_pocket: "Only the pocket that made this packet can fund it.",
  invalid_thanks: "Write a short thank-you, up to 60 characters.",
  not_claimed: "Open an envelope first, then you can say thanks.",
  thanks_locked: "Your thank-you can no longer be changed.",
  invalid_telegram: "Telegram could not confirm your account. Close the Mini App and open it again.",
  stale_telegram: "This Telegram session is more than a day old. Close the Mini App and open it again.",
  rate_limited: "That's a lot of tries in a short time. Please wait a few minutes and try again.",
};

export function messageFor(code: string | undefined, fallback = "Something went wrong. Please try again."): string {
  return (code && MESSAGES[code]) || fallback;
}
