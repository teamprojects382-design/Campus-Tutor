"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import type { Document } from "@/features/documents/types";

export function useDocumentProcessing(documents: Document[]) {
  const router = useRouter();
  const abortRef = useRef<AbortController | null>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let stopped = false;
    let networkErrors = 0;
    const controller = new AbortController();
    abortRef.current = controller;

    async function pump() {
      while (!stopped) {
        const next = documents.find((document) => document.processingStatus === "pending" || document.processingStatus === "processing");
        if (!next) return;

        try {
          const response = await fetch(`/api/documents/${next.id}/process`, { method: "POST", signal: controller.signal });
          if (!response.ok) {
            networkErrors += 1;
            if (networkErrors >= 5) { setPaused(true); return; }
            await new Promise((resolve) => setTimeout(resolve, 1000));
            continue;
          }
          networkErrors = 0;
          const result = await response.json() as { done: boolean; busy: boolean; retryAfterMs?: number };
          router.refresh();
          if (result.done) return;
          if (result.busy && typeof result.retryAfterMs === "number") {
            const retryAfterMs = result.retryAfterMs;
            await new Promise((resolve) => setTimeout(resolve, Math.min(retryAfterMs, 5000)));
          } else {
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        } catch {
          if (controller.signal.aborted) return;
          networkErrors += 1;
          if (networkErrors >= 5) { setPaused(true); return; }
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
      }
    }

    void pump();
    return () => {
      stopped = true;
      controller.abort();
    };
  }, [documents, router]);

  return { paused, retry: () => { setPaused(false); router.refresh(); } };
}
