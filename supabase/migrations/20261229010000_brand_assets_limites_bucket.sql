-- Zodyn — auditoria 18 brechas, item 16 (formato/tamanho de upload).
-- Segunda barreira no bucket brand-assets: file_size_limit e
-- allowed_mime_types no próprio bucket, além da policy de INSERT/UPDATE
-- (20261125000000: pasta do dono + contentType da lista + 1–3 MB).
-- Se a policy cair ou for afrouxada, o Storage continua recusando
-- arquivo > 3 MB ou fora de PNG/JPEG/WebP.
--
-- Idempotente e segura sem o bucket: UPDATE sem linha correspondente
-- não faz nada (não cria bucket nem policy). Pode rodar mais de uma
-- vez, inteiro de uma vez no SQL Editor. NÃO aplicada automaticamente:
-- aplicar manualmente no Supabase quando for publicar esta frente.
-- 3145728 = 3 * 1024 * 1024, o mesmo teto do cliente
-- (src/lib/image-file.ts MAX_IMAGE_BYTES) e da policy.

BEGIN;

UPDATE storage.buckets
SET
  file_size_limit = 3145728,
  allowed_mime_types = ARRAY['image/png', 'image/jpeg', 'image/webp']
WHERE name = 'brand-assets';

COMMIT;
