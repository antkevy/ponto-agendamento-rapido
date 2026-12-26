import { Link } from "@tanstack/react-router";

export function BrandLogo({
  to = "/",
  size = "md",
  className = "",
}: {
  to?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const dim = size === "lg" ? "h-12" : size === "sm" ? "h-8" : "h-10";
  return (
    <Link to={to} className={`inline-flex shrink-0 ${className}`} aria-label="Zodyn">
      <img
        src="/zodyn-logo-pronta.svg?v=pronta"
        alt="Zodyn"
        className={`${dim} w-auto rounded-lg object-contain`}
      />
    </Link>
  );
}
