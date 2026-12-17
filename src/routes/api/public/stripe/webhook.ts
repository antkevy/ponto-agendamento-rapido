import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/stripe/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { handleStripeWebhook } = await import("@/lib/stripe-billing.server");
          return await handleStripeWebhook(request);
        } catch {
          return Response.json({ error: "webhook_unavailable" }, { status: 503 });
        }
      },
    },
  },
});
