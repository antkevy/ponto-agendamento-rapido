import { useRef, useState } from "react";
import { Upload, Link as LinkIcon, X, ImageIcon, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  IMAGE_ACCEPT,
  imageFileProblem,
  imageMagicProblem,
  prepareImageForUpload,
} from "@/lib/image-file";
import { optimizedImageUrl } from "@/lib/image";
import { HelpTip } from "@/components/help-tip";

const TEN_YEARS = 60 * 60 * 24 * 365 * 10;

export function ImageUpload({
  value,
  onChange,
  label = "Imagem",
  help,
  shape = "square",
  folder = "misc",
}: {
  value: string;
  onChange: (url: string) => void;
  label?: string;
  help?: { purpose: string; how: string };
  shape?: "square" | "circle";
  folder?: string;
}) {
  const [mode, setMode] = useState<"file" | "url">("file");
  const [uploading, setUploading] = useState(false);
  // Etapa real do envio (sem % inventado): preparar -> enviar -> finalizar.
  const [uploadStage, setUploadStage] = useState<"preparando" | "enviando" | "finalizando">(
    "preparando",
  );
  // Guarda o arquivo que falhou para oferecer nova tentativa segura.
  const [failedFile, setFailedFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Objeto enviado nesta sessão: permite limpar órfãos ao remover a imagem ou
  // ao tentar de novo depois de uma falha.
  const uploadedPathRef = useRef<string | null>(null);

  const preview = value?.trim() || "";
  const previewCls =
    shape === "circle"
      ? "h-20 w-20 rounded-full object-cover border border-border"
      : "h-20 w-20 rounded-xl object-cover border border-border";

  async function removeUploaded() {
    const path = uploadedPathRef.current;
    uploadedPathRef.current = null;
    if (path) await supabase.storage.from("brand-assets").remove([path]);
  }

  async function handleFile(file: File) {
    const problem = imageFileProblem(file);
    if (problem) return toast.error(problem);
    // Magic bytes: file.type pode ser forjado; a assinatura, não.
    const magicProblem = await imageMagicProblem(file);
    if (magicProblem) return toast.error(magicProblem);
    setUploading(true);
    setUploadStage("preparando");
    setFailedFile(null);
    try {
      // Tentativa nova: descarta o objeto da tentativa anterior.
      await removeUploaded();
      const { data: sess } = await supabase.auth.getSession();
      const uid = sess.session?.user.id;
      if (!uid) throw new Error("Faça login novamente.");
      const prepared = await prepareImageForUpload(
        file,
        folder === "employees" || folder === "logo" ? 512 : 800,
      );
      setUploadStage("enviando");
      const ext = (prepared.name.split(".").pop() || "png").toLowerCase();
      const path = `${uid}/${folder}/${crypto.randomUUID()}.${ext}`;
      const { error: upErr } = await supabase.storage.from("brand-assets").upload(path, prepared, {
        cacheControl: "31536000",
        upsert: false,
        contentType: prepared.type,
      });
      if (upErr) throw upErr;
      uploadedPathRef.current = path;
      setUploadStage("finalizando");
      const { data: signed, error: signErr } = await supabase.storage
        .from("brand-assets")
        .createSignedUrl(path, TEN_YEARS);
      if (signErr) throw signErr;
      onChange(signed.signedUrl);
      toast.success("Imagem enviada!");
    } catch (e) {
      setFailedFile(file);
      toast.error((e as Error).message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function handleRemove() {
    await removeUploaded();
    setFailedFile(null);
    onChange("");
  }

  return (
    <div className="space-y-2">
      <span className="inline-flex max-w-full items-center gap-0.5">
        <span className="text-sm font-medium">{label}</span>
        {help && <HelpTip label={label} purpose={help.purpose} how={help.how} />}
      </span>
      <div className="flex items-start gap-3 pt-3">
        {preview ? (
          <div className="relative shrink-0">
            <img
              src={optimizedImageUrl(preview, 256) ?? preview}
              alt=""
              decoding="async"
              className={`${previewCls} bg-muted`}
            />
            <button
              type="button"
              onClick={() => void handleRemove()}
              aria-label="Remover imagem"
              className="absolute -top-1.5 -right-1.5 grid !h-8 !max-h-8 !min-h-8 !w-8 !max-w-8 !min-w-8 shrink-0 place-items-center rounded-full border border-border bg-card p-0 text-muted-foreground shadow-sm transition-colors hover:border-destructive/40 hover:bg-card hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div
            className={`${previewCls} grid place-items-center bg-secondary text-muted-foreground`}
          >
            <ImageIcon className="h-6 w-6" />
          </div>
        )}

        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode("file")}
              data-selected={mode === "file"}
              aria-pressed={mode === "file"}
              className="chip !min-h-[44px] text-xs"
            >
              <Upload className="h-3 w-3 mr-1 inline" /> Arquivo
            </button>
            <button
              type="button"
              onClick={() => setMode("url")}
              data-selected={mode === "url"}
              aria-pressed={mode === "url"}
              className="chip !min-h-[44px] text-xs"
            >
              <LinkIcon className="h-3 w-3 mr-1 inline" /> URL
            </button>
          </div>
          {mode === "file" ? (
            <div>
              <input
                ref={fileRef}
                type="file"
                accept={IMAGE_ACCEPT}
                onChange={(e) => e.target.files?.[0] && void handleFile(e.target.files[0])}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => {
                  if (failedFile) void handleFile(failedFile);
                  else fileRef.current?.click();
                }}
                disabled={uploading}
                className="btn-outline-brand !py-2 text-sm w-full disabled:opacity-60 inline-flex items-center justify-center gap-2"
              >
                {uploading ? (
                  uploadStage === "preparando" ? (
                    "Preparando imagem…"
                  ) : uploadStage === "enviando" ? (
                    "Enviando…"
                  ) : (
                    "Finalizando…"
                  )
                ) : failedFile ? (
                  <>
                    <RotateCw className="h-3.5 w-3.5" /> Tentar novamente
                  </>
                ) : (
                  "Selecionar imagem"
                )}
              </button>
              {failedFile && !uploading && (
                <p role="alert" className="text-xs text-destructive mt-1 break-all">
                  Falhou ao enviar {failedFile.name}. Tente novamente.
                </p>
              )}
              <p className="text-xs text-muted-foreground mt-1">
                PNG, JPG ou WEBP — até 3 MB. A imagem é otimizada automaticamente ao enviar.
              </p>
            </div>
          ) : (
            <input
              aria-label="URL da imagem"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder="https://..."
              className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-ring text-sm"
            />
          )}
        </div>
      </div>
    </div>
  );
}
