"use client";

import { useState } from "react";

export default function PhotoUpload({
  itemId,
  onSaved,
}: {
  itemId: string;
  onSaved: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <div>
      <label className="inline-block cursor-pointer rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold">
        {busy ? "Uploading…" : "Upload / replace photo"}
        <input
          className="sr-only"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={busy}
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            if (file.size > 1_500_000) {
              setError("Maximum 1.5 MB. Use JPEG, PNG or WebP.");
              return;
            }
            setBusy(true);
            setError("");
            try {
              const form = new FormData();
              form.append("file", file);
              form.append("itemId", itemId);
              const response = await fetch("/api/inventory/upload", {
                method: "POST",
                body: form,
              });
              const data = await response.json() as { message?: string };
              if (!response.ok) throw new Error(data.message || "Upload failed");
              await onSaved();
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : "Upload failed");
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {error && <p role="alert" className="mt-2 text-xs text-rose-600">{error}</p>}
    </div>
  );
}
