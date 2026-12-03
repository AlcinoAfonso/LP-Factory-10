"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  nicheVoiceMaxBytes, nicheVoiceMaxSeconds, type NicheVoiceAction,
} from "@/onboarding/niche-agent/voice-contract";

type Phase = "idle" | "permission" | "recording" | "transcribing";
type Capture = {
  id: string;
  stream?: MediaStream;
  recorder?: MediaRecorder;
  timer?: number;
  chunks: Blob[];
  bytes: number;
  send: boolean;
};

const formats = ["audio/webm;codecs=opus", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm"];
// Leave room for the timer tick and the final encoded packet under the server cap.
const autoStopAtMs = (nicheVoiceMaxSeconds - 1) * 1000;
const unavailable = "O microfone não está disponível. Você pode continuar digitando.";
const interrupted = "A gravação foi interrompida. Grave novamente ou continue digitando.";
const failed = "Não foi possível transcrever. Tente novamente ou continue digitando.";

export type NicheVoiceControl = { cancel: () => void; hasAudio: () => boolean };

export function useNicheVoice({
  account, dialogueId, version, action, onText,
}: {
  account: string;
  dialogueId: string | null;
  version: number;
  action?: NicheVoiceAction;
  onText: (value: string) => void;
}) {
  const active = useRef<Capture | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState<{ text: string; error?: true } | null>(null);

  const release = useCallback(() => {
    const capture = active.current;
    active.current = null;
    if (!capture) return;
    window.clearInterval(capture.timer);
    if (capture.recorder) {
      capture.recorder.ondataavailable = null;
      capture.recorder.onerror = null;
      capture.recorder.onstop = null;
      if (capture.recorder.state !== "inactive") capture.recorder.stop();
    }
    capture.stream?.getTracks().forEach(track => {
      track.onended = null;
      track.stop();
    });
    capture.chunks.length = 0;
  }, []);

  useLayoutEffect(() => {
    let current = true;
    queueMicrotask(() => {
      if (current && !active.current) {
        setPhase("idle");
        setNotice(null);
      }
    });
    function onHide() {
      if (!active.current) return;
      release();
      setPhase("idle");
      setNotice({ text: interrupted, error: true });
    }
    function onVisibilityChange() {
      if (document.hidden) onHide();
    }
    if (action) {
      window.addEventListener("pagehide", onHide);
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    return () => {
      current = false;
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      release();
    };
  }, [account, dialogueId, version, action, release]);

  function end(message?: string) {
    release();
    setPhase("idle");
    setNotice(message ? { text: message, error: true } : null);
  }

  function stop() {
    const capture = active.current;
    if (!capture?.recorder || capture.recorder.state !== "recording") return;
    capture.send = true;
    window.clearInterval(capture.timer);
    setPhase("transcribing");
    capture.recorder.stop();
  }

  async function start() {
    if (active.current || !action) return;
    const mimeType = typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
      ? formats.find(format => MediaRecorder.isTypeSupported(format)) : undefined;
    if (!mimeType || !navigator.mediaDevices?.getUserMedia) {
      end(unavailable);
      return;
    }

    const capture: Capture = { id: crypto.randomUUID(), chunks: [], bytes: 0, send: false };
    active.current = capture;
    setElapsed(0);
    setNotice(null);
    setPhase("permission");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (active.current !== capture) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      capture.stream = stream;
      stream.getAudioTracks().forEach(track => {
        track.onended = () => { if (active.current === capture && !capture.send) end(interrupted); };
      });
      const recorder = new MediaRecorder(stream, { mimeType });
      capture.recorder = recorder;
      recorder.ondataavailable = event => {
        if (active.current !== capture || !event.data.size) return;
        capture.bytes += event.data.size;
        if (capture.bytes > nicheVoiceMaxBytes) {
          end("O áudio excedeu 3 MB. Grave uma mensagem mais curta ou continue digitando.");
          return;
        }
        capture.chunks.push(event.data);
      };
      recorder.onerror = () => { if (active.current === capture) end(interrupted); };
      recorder.onstop = async () => {
        if (active.current !== capture) return;
        if (!capture.send || !capture.bytes) {
          end(capture.send ? "A gravação ficou vazia. Grave novamente ou continue digitando." : interrupted);
          return;
        }
        stream.getTracks().forEach(track => track.stop());
        const type = (capture.chunks[0].type || recorder.mimeType || mimeType).split(";")[0];
        const audio = new Blob(capture.chunks, { type });
        capture.chunks.length = 0;
        const data = new FormData();
        data.set("account", account);
        data.set("captureId", capture.id);
        if (dialogueId) data.set("dialogueId", dialogueId);
        data.set("version", String(version));
        data.set("audio", audio, type === "audio/mp4" ? "audio.mp4" : "audio.webm");
        try {
          const result = await action(data);
          if (active.current !== capture) return;
          if (!result.ok) {
            end(result.message);
            return;
          }
          end();
          onText(result.text);
          setNotice({ text: "Transcrição incluída. Revise o texto antes de enviar." });
        } catch {
          if (active.current === capture) end(failed);
        }
      };
      recorder.start(1000);
      const started = performance.now();
      setPhase("recording");
      capture.timer = window.setInterval(() => {
        const recordingMs = performance.now() - started;
        const seconds = Math.floor(recordingMs / 1000);
        setElapsed(Math.min(seconds, nicheVoiceMaxSeconds));
        if (recordingMs >= autoStopAtMs) stop();
      }, 250);
    } catch (error) {
      if (active.current !== capture) return;
      end(error instanceof DOMException && error.name === "NotAllowedError"
        ? "O acesso ao microfone foi recusado. Você pode continuar digitando." : unavailable);
    }
  }

  return {
    phase, elapsed, notice, start, stop,
    cancel: () => end(),
    isBusy: () => active.current !== null,
    hasAudio: () => Boolean(active.current?.recorder),
  };
}
