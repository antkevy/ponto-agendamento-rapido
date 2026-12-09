REVOKE ALL ON FUNCTION public.client_subscription_dashboard(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.client_subscription_dashboard(text,text) TO service_role;