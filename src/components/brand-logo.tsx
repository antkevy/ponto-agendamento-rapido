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
  const dim = size === "lg" ? "h-10" : size === "sm" ? "h-7" : "h-8";
  return (
    <Link to={to} className={`inline-flex shrink-0 ${className}`} aria-label="Zodyn">
      <img
        src="/zodyn-logo-pronta.svg?v=pb"
        alt="Zodyn"
        className={`${dim} w-auto object-contain dark:invert`}
      />
    </Link>
  );
}
