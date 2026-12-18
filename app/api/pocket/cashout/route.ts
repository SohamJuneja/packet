import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { error, json, readJson } from "@/lib/http";
import { formatCkb } from "@/lib/money";
import { POCKET_COOKIE, requestCashout, type CashoutCode } from "@/lib/pocket";
import { LIMITS, rateLimited } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const STATUS: Record<CashoutCode, number> = {
  no_pocket: 404,
  invalid_request: 400,
  invalid_amount: 400,
  invalid_invoice: 400,
  wrong_currency: 400,
  missing_amount: 400,
  zero_amount: 400,
  invoice_already_used: 409,
  insufficient_balance: 400,
  cashout_pending: 409,
  no_route: 422,
  node_unavailable: 503,
};

export async function POST(req: Request) {
  const limited = rateLimited(req, LIMITS.cashout);
  if (limited) return limited;
  const body = await readJson(req);
  if (!body) return error("invalid_request", 400, { message: "Send a JSON body." });
  const token = (await cookies()).get(POCKET_COOKIE)?.value;
  const res = await requestCashout(appDeps(), token, body);
  if (!res.ok) return error(res.code, STATUS[res.code]);
  return json({
    paymentId: res.paymentId,
    status: res.status,
    amountShannons: res.amountShannons.toString(),
    amountCkb: formatCkb(res.amountShannons),
    invoice: res.invoice,
    paymentHash: res.paymentHash,
  });
}
