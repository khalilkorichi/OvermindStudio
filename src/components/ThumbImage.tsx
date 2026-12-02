import React, { useEffect, useState } from "react";
import { FileImage, FileText } from "lucide-react";
import { api } from "../api";

const clientThumbMemo = new Map<string, string>();

export const ThumbImage: React.FC<{
  filepath: string;
  isImage: boolean;
  extension?: string;
  sizeClass?: string;
  maxSize?: number;
}> = ({ filepath, isImage, extension = "", sizeClass = "w-14 h-14", maxSize = 144 }) => {
  const [src, setSrc] = useState<string | null>(() => clientThumbMemo.get(filepath) ?? null);

  useEffect(() => {
    if (!isImage || !filepath) return;
    const cached = clientThumbMemo.get(filepath);
    if (cached) {
      setSrc(cached);
      return;
    }
    let cancelled = false;
    api
      .getThumbnail(filepath, maxSize)
      .then((dataUrl) => {
        if (!cancelled) {
          if (clientThumbMemo.size > 200) {
            const firstKey = clientThumbMemo.keys().next().value;
            if (firstKey) clientThumbMemo.delete(firstKey);
          }
          clientThumbMemo.set(filepath, dataUrl);
          setSrc(dataUrl);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [filepath, isImage, maxSize]);

  if (src) {
    return (
      <img
        src={src}
        alt=""
        className={`${sizeClass} rounded-lg object-cover border border-[var(--border-subtle)] shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-lg elevated flex flex-col items-center justify-center shrink-0 text-[var(--text-muted)]`}
    >
      {isImage ? <FileImage className="w-5 h-5" /> : <FileText className="w-5 h-5" />}
      {extension && (
        <span className="text-[10px] font-bold mt-0.5 uppercase tracking-wide">
          {extension.slice(0, 4)}
        </span>
      )}
    </div>
  );
};
