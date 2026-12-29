import { test } from "node:test";
import assert from "node:assert/strict";
import { detectImageType, imageMagicProblem } from "../../src/lib/image-file.ts";

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01];
const WEBP = [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];

test("magic bytes PNG/JPEG/WebP", () => {
  assert.equal(detectImageType(new Uint8Array(PNG)), "image/png");
  assert.equal(detectImageType(new Uint8Array(JPEG)), "image/jpeg");
  assert.equal(detectImageType(new Uint8Array(WEBP)), "image/webp");
});

test("magic bytes recusa spoof e truncado", () => {
  // HTML renomeado, RIFF que não é WebP (ex.: WAV) e arquivo curto.
  assert.equal(detectImageType(new TextEncoder().encode("<html><script>")), null);
  const wav = [...WEBP];
  wav[8] = 0x57; // "WAVE" em vez de "WEBP"
  wav[9] = 0x41;
  wav[10] = 0x56;
  wav[11] = 0x45;
  assert.equal(detectImageType(new Uint8Array(wav)), null);
  assert.equal(detectImageType(new Uint8Array([0x89, 0x50])), null);
  assert.equal(detectImageType(new Uint8Array([])), null);
});

test("imageMagicProblem confere assinatura contra o tipo declarado", async () => {
  const ok = new File([new Uint8Array(PNG)], "logo.png", { type: "image/png" });
  assert.equal(await imageMagicProblem(ok), null);
  const spoof = new File(["<html>oi</html>"], "logo.png", { type: "image/png" });
  assert.match((await imageMagicProblem(spoof)) ?? "", /não é uma imagem/);
  const trocado = new File([new Uint8Array(JPEG)], "logo.png", { type: "image/png" });
  assert.match((await imageMagicProblem(trocado)) ?? "", /não é uma imagem/);
});
