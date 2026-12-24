/**
 * voice_control.js — Browser-native Web Speech API command listener ($0, no backend).
 * Also offers optional Web SpeechSynthesis TTS confirmation.
 */

import { MODES } from "./state_manager.js";

const SpeechRecognitionImpl =
  window.SpeechRecognition || window.webkitSpeechRecognition || null;

export function parseVoiceCommand(rawText, partNames = []) {
  const text = rawText.toLowerCase().trim();
  if (!text) return null;

  // One-shot assembly / view actions first
  if (/\b(explode|disassemble|open up|pull apart|take apart)\b/.test(text)) {
    return { type: "EXPLODE" };
  }
  if (/\b(assemble|combine|close up|put together)\b/.test(text)) {
    return { type: "ASSEMBLE" };
  }
  if (/\b(recalibrate|calibrate)\b/.test(text)) {
    return { type: "RECALIBRATE" };
  }
  if (/\b(reset|home|center|put back|snap back|return)\b/.test(text)) {
    return { type: "RESET" };
  }
  if (/\b(pause gears?|stop gears?|freeze gears?)\b/.test(text)) {
    return { type: "SPIN_OFF" };
  }
  if (/\b(spin gears?|start gears?|run gears?)\b/.test(text)) {
    return { type: "SPIN_ON" };
  }

  // Named part selection
  if (/\b(clear selection|deselect|clear highlight|no part|whole machine|entire machine|all parts|everything)\b/.test(text)) {
    return { type: "SELECT_PART", value: null };
  }
  // Match longest part name first so "main gear" beats "gear"
  const sortedParts = [...partNames].sort((a, b) => b.length - a.length);
  for (const part of sortedParts) {
    if (text.includes(part.toLowerCase())) {
      return { type: "SELECT_PART", value: part };
    }
  }
  if (/\b(small gear|pinion)\b/.test(text)) {
    const match = partNames.find((p) => p.toLowerCase().includes("pinion"));
    if (match) return { type: "SELECT_PART", value: match };
  }
  if (/\b(big gear|large gear|main gear)\b/.test(text)) {
    const match = partNames.find((p) => p.toLowerCase().includes("main"));
    if (match) return { type: "SELECT_PART", value: match };
  }
  if (/\b(cover|case|housing)\b/.test(text)) {
    const match = partNames.find((p) => p.toLowerCase().includes("housing"));
    if (match) return { type: "SELECT_PART", value: match };
  }

  // Mode commands
  if (/\b(rotate|turn|spin)\b/.test(text)) {
    return { type: "MODE", value: MODES.ROTATE };
  }
  if (/\b(zoom|scale|size|bigger|smaller)\b/.test(text)) {
    return { type: "MODE", value: MODES.ZOOM };
  }
  if (/\b(move|drag|grab|pull|translate)\b/.test(text)) {
    return { type: "MODE", value: MODES.MOVE };
  }
  if (/\b(select|inspect|highlight|part mode)\b/.test(text)) {
    return { type: "MODE", value: MODES.SELECT };
  }
  if (/\b(stop|idle|lock|freeze|wait)\b/.test(text)) {
    return { type: "MODE", value: MODES.IDLE };
  }

  return null;
}

export class VoiceController {
  constructor({ onCommand, onTranscript, onStatus }) {
    this.onCommand = onCommand;
    this.onTranscript = onTranscript;
    this.onStatus = onStatus;
    this.supported = Boolean(SpeechRecognitionImpl);
    this.listening = false;
    this.ttsEnabled = false;
    this.recognition = null;
    this._lastFinalAt = 0;
  }

  speak(message) {
    if (!this.ttsEnabled || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(message);
      utter.rate = 1.08;
      utter.volume = 0.7;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore speech synthesis errors on restricted browsers
    }
  }

  start() {
    if (!this.supported) {
      this.onStatus?.("Speech API unavailable in this browser — use Chrome or Edge (buttons still work).");
      return false;
    }
    if (this.listening) return true;

    const rec = new SpeechRecognitionImpl();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";

    rec.onstart = () => {
      this.listening = true;
      this.onStatus?.("Listening... say: rotate, zoom, explode, assemble, main gear, reset");
    };

    rec.onresult = (event) => {
      let latest = "";
      let isFinal = false;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        latest = event.results[i][0].transcript;
        if (event.results[i].isFinal) isFinal = true;
      }
      const cleaned = latest.trim();
      if (!cleaned) return;
      this.onTranscript?.(cleaned);
      if (isFinal) {
        const now = performance.now();
        if (now - this._lastFinalAt > 350) {
          this._lastFinalAt = now;
          this.onCommand?.(cleaned);
        }
      }
    };

    rec.onerror = (event) => {
      if (event.error === "not-allowed") {
        this.listening = false;
        this.onStatus?.("Microphone permission denied.");
      } else if (event.error !== "no-speech" && event.error !== "aborted") {
        this.onStatus?.(`Voice note: ${event.error}`);
      }
    };

    rec.onend = () => {
      // Auto-restart while the user keeps voice active
      if (this.listening) {
        try {
          rec.start();
        } catch {
          // Will restart on next click
        }
      }
    };

    this.recognition = rec;
    this.listening = true;
    try {
      rec.start();
      return true;
    } catch {
      this.listening = false;
      this.onStatus?.("Could not start microphone listener.");
      return false;
    }
  }

  stop() {
    this.listening = false;
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // Ignore
      }
      this.recognition = null;
    }
    this.onStatus?.("Voice stopped.");
  }
}
