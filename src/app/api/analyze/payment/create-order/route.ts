import { NextResponse } from "next/server";
import Razorpay from "razorpay";

// Razorpay credentials come from the environment:
//   NEXT_PUBLIC_RAZORPAY_KEY_ID   (public key id, also used by the checkout in the browser)
//   RAZORPAY_KEY_SECRET           (SECRET - server only, never prefix it with NEXT_PUBLIC_)
// The old hard-coded TEST keys are kept ONLY as a fallback for test mode so the current setup keeps working
// until the env vars are added. Set the env vars, rotate that test secret in the Razorpay dashboard and delete the fallback.
const FALLBACK_TEST_KEY_ID = "rzp_test_TK9kvfQQvEx2rQ";
const FALLBACK_TEST_KEY_SECRET = "iVdR31CP1XIprB3wsNK4gP0h";

export async function POST(req: Request) {
  try {
    const envSecret = process.env.RAZORPAY_KEY_SECRET;
    const keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || FALLBACK_TEST_KEY_ID;
    const keySecret = envSecret || FALLBACK_TEST_KEY_SECRET;
    if (!envSecret) {
      console.warn("[create-order] RAZORPAY_KEY_SECRET is not set - using the built-in TEST fallback keys.");
      if (process.env.NODE_ENV === "production" && !keyId.startsWith("rzp_test_")) {
        return NextResponse.json({ error: "Payment gateway is not configured." }, { status: 500 });
      }
    }

    const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });

    const { amount } = await req.json();
    const rupees = Number(amount);
    if (!Number.isFinite(rupees) || rupees <= 0 || rupees > 500000) {
      return NextResponse.json({ error: "Invalid amount" }, { status: 400 });
    }

    const order = await razorpay.orders.create({
      amount: Math.round(rupees * 100),
      currency: "INR",
      receipt: "receipt_" + Date.now(),
    });

    return NextResponse.json({ id: order.id }, { status: 200 });
  } catch (error: any) {
    console.error("Razorpay Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
