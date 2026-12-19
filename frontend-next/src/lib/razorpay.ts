/** Razorpay Checkout (port of razorpay_web.dart). Resolves to the payment fields, {error}, or null when dismissed. */
/* eslint-disable @typescript-eslint/no-explicit-any */
function ensureScript(): Promise<void> {
  if (typeof window !== "undefined" && (window as any).Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    const t = setTimeout(() => reject(new Error("timeout")), 20000);
    s.onload = () => {
      clearTimeout(t);
      resolve();
    };
    s.onerror = () => {
      clearTimeout(t);
      reject(new Error("Could not load Razorpay"));
    };
    document.head.append(s);
  });
}

export async function openRazorpayCheckout(o: {
  keyId: string;
  orderId: string;
  amountPaise: number;
  name: string;
  description: string;
  prefillName?: string;
  prefillEmail?: string;
  prefillPhone?: string;
}): Promise<Record<string, string> | null> {
  try {
    await ensureScript();
  } catch {
    return { error: "The payment window could not load. Check your connection and try again." };
  }
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: Record<string, string> | null) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const rz = new (window as any).Razorpay({
      key: o.keyId,
      order_id: o.orderId,
      amount: o.amountPaise,
      currency: "INR",
      name: o.name,
      description: o.description,
      prefill: { name: o.prefillName ?? "", email: o.prefillEmail ?? "", contact: o.prefillPhone ?? "" },
      theme: { color: "#2b37ee" },
      handler: (r: any) => finish(Object.fromEntries(Object.entries(r ?? {}).map(([k, v]) => [k, `${v}`]))),
      modal: { ondismiss: () => finish(null) },
    });
    rz.on("payment.failed", (r: any) => finish({ error: `${r?.error?.description ?? "Payment failed"}` }));
    rz.open();
  });
}
