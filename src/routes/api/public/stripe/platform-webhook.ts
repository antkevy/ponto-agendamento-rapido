import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/stripe/platform-webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const { handleStripePlatformWebhook } = await import("@/lib/stripe-billing.server");
          return await handleStripePlatformWebhook(request);
        } catch {
          return Response.json({ error: "webhook_unavailable" }, { status: 503 });
        }
      },
    },
  },
});
