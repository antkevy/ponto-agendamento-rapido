import { Link } from "@tanstack/react-router";
import { ZodynLogoSymbol } from "@/components/zodym-mascots";

export function BrandLogo({
  to = "/",
  size = "md",
  className = "",
}: {
  to?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const dim = size === "lg" ? "w-11 h-11" : size === "sm" ? "w-8 h-8" : "w-10 h-10";
  const text = size === "lg" ? "text-2xl" : size === "sm" ? "text-lg" : "text-2xl";

  return (
    <Link to={to} className={`flex items-center gap-2.5 ${className}`}>
      <ZodynLogoSymbol className={`${dim} object-contain`} />
      <span className={`${text} font-extrabold tracking-[-0.03em] text-foreground`}>Zodyn</span>
    </Link>
  );
}
