import { useMutation, useQuery } from "@tanstack/react-query";
import { CreditCard, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SubscriptionCard } from "@/components/subscription-card";
import type { SubscriptionView } from "@/lib/subscription-model";
import { CaptchaField } from "@/components/captcha-field";
import { requireCaptchaTokenProd } from "@/lib/captcha-client";
import { openCustomerPortal } from "@/lib/stripe-api";
import { useState } from "react";

/** Contact + access code validated by the existing rate-limited lookup in SQL. */
export function ClientSubscriptions({ contact, code }: { contact: string; code: string }) {
  const query = useQuery({
    queryKey: ["client-subscriptions", contact, code],
    enabled: !!contact && /^\d{6}$/.test(code),
    queryFn: async () => {
      const response = await fetch("/api/subscriptions/mine", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contact, code }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        items?: SubscriptionView[];
        error?: string;
      };
      if (!response.ok) {
        throw new Error(payload.error ?? "Não foi possível consultar suas assinaturas.");
      }
      return { missing: false, items: payload.items ?? [] };
    },
    retry: false,
  });
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const portal = useMutation({
    mutationFn: (subscriptionId: string) => {
      requireCaptchaTokenProd(captchaToken);
      return openCustomerPortal({ subscription_id: subscriptionId, code, captchaToken });
    },
    onSuccess: ({ url }) => {
      window.location.href = url;
    },
    onError: (error: Error) => {
      toast.error(error.message);
      setCaptchaToken(null);
      setCaptchaKey((key) => key + 1);
    },
  });
  if (!contact || !/^\d{6}$/.test(code)) return null;
  if (query.data && !query.data.missing && query.data.items.length === 0) return null;
  return (
    <section className="mt-8 space-y-4">
      <h2 className="text-xl font-bold text-foreground inline-flex items-center gap-2">
        <CreditCard className="h-5 w-5" />
        Minhas assinaturas
      </h2>
      {query.isPending ? (
        <div className="skeleton h-20" />
      ) : query.isError ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-muted-foreground">{query.error.message}</p>
          <Button variant="outline" className="min-h-11" onClick={() => query.refetch()}>
            Tentar novamente
          </Button>
        </div>
      ) : query.data?.missing ? (
        <p role="status" className="text-sm text-muted-foreground">
          A consulta de assinaturas ainda não está disponível.
        </p>
      ) : (
        <>
          <CaptchaField onToken={setCaptchaToken} resetKey={captchaKey} />
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            {(query.data?.items ?? []).map((sub) => (
              <SubscriptionCard
                key={sub.id}
                subscription={sub}
                customer
                action={
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full min-h-11"
                    onClick={() => portal.mutate(sub.id)}
                    disabled={portal.isPending}
                  >
                    {portal.isPending ? <Loader2 className="animate-spin" /> : <ExternalLink />}
                    Gerenciar assinatura
                  </Button>
                }
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
