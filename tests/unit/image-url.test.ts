import { test } from "node:test";
import assert from "node:assert/strict";
import { optimizedImageUrl } from "../../src/lib/image.ts";

test("brand-assets assinada vira pública sem query", () => {
  assert.equal(
    optimizedImageUrl(
      "https://x.supabase.co/storage/v1/object/sign/brand-assets/u/logo/a.webp?token=abc",
      192,
    ),
    "https://x.supabase.co/storage/v1/object/public/brand-assets/u/logo/a.webp",
  );
});

test("URL externa e bucket privado ficam intactos", () => {
  const external = "https://example.com/foto.jpg?w=2000";
  assert.equal(optimizedImageUrl(external, 400), external);
  const priv = "https://x.supabase.co/storage/v1/object/sign/privado/u/a.png?token=abc";
  assert.equal(optimizedImageUrl(priv, 400), priv);
});

test("nulo/vazio devolve null", () => {
  assert.equal(optimizedImageUrl(null), null);
  assert.equal(optimizedImageUrl(undefined), null);
  assert.equal(optimizedImageUrl(""), null);
});
