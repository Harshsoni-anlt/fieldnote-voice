/**
 * Recording and decoding, entirely in the browser.
 *
 * This file is why the server has no audio dependencies and no ffmpeg step.
 * `AudioContext.decodeAudioData` already handles webm/opus, mp3, m4a, wav and
 * ogg — every browser ships those codecs — so we decode here, downsample to
 * 16 kHz mono, and send plain WAV. The backend then only needs stdlib `wave`.
 *
 * 16 kHz mono is also what speech models want, and it makes a one-minute note
 * about 1.9 MB instead of 10.
 */

export const TARGET_RATE = 16000;

export type Recorder = {
  stop: () => Promise<Blob>;
  cancel: () => void;
  /** 0..1, for a live level meter. Reading it costs nothing. */
  level: () => number;
};

/** Ask for the mic and start capturing. Rejects with a usable message. */
export async function startRecording(): Promise<Recorder> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      "This browser will not give access to a microphone. Safari and Chrome both " +
        "work; note that browsers only allow recording on localhost or over HTTPS.",
    );
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === "NotAllowedError") {
      throw new Error("Microphone permission was refused. Allow it in the address bar and try again.");
    }
    if (name === "NotFoundError") {
      throw new Error("No microphone found. Check one is connected and selected in system settings.");
    }
    throw new Error(`Could not open the microphone: ${(e as Error).message}`);
  }

  // Level meter, so a person can see the mic is actually hearing them before
  // they talk for a minute into a dead input.
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Uint8Array(analyser.fftSize);

  // Let the browser pick a container it can actually produce; we re-encode anyway.
  const mime = ["audio/webm", "audio/mp4", "audio/ogg"].find(
    (m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m),
  );
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks: BlobPart[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.start();

  const teardown = () => {
    stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
  };

  return {
    level: () => {
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128) / 128);
      return peak;
    },
    cancel: () => {
      try {
        rec.stop();
      } catch {
        /* already stopped */
      }
      teardown();
    },
    stop: () =>
      new Promise<Blob>((resolve) => {
        rec.onstop = () => {
          teardown();
          resolve(new Blob(chunks, { type: rec.mimeType || "audio/webm" }));
        };
        rec.stop();
      }),
  };
}

/** Any audio the browser can decode → 16 kHz mono 16-bit WAV. */
export async function toWav(input: Blob | File): Promise<Blob> {
  const bytes = await input.arrayBuffer();
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(bytes.slice(0));
  } catch {
    throw new Error(
      `Could not read ${"name" in input ? input.name : "that recording"}. ` +
        "Supported: wav, mp3, m4a, webm, ogg.",
    );
  } finally {
    ctx.close().catch(() => {});
  }

  // Mix to mono first — averaging channels keeps more of a quiet voice than
  // discarding all but the first.
  const chans = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i));
  const mono = new Float32Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) {
    let sum = 0;
    for (const c of chans) sum += c[i];
    mono[i] = sum / chans.length;
  }

  return encodeWav(resample(mono, decoded.sampleRate, TARGET_RATE), TARGET_RATE);
}

/**
 * Linear resample. Adequate here: browsers capture at 44.1/48 kHz, we are going
 * down to 16 kHz, and speech energy lives well below the new Nyquist.
 */
function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(x.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    const a = Math.floor(pos);
    const frac = pos - a;
    out[i] = x[a] * (1 - frac) + (x[a + 1] ?? x[a]) * frac;
  }
  return out;
}

function encodeWav(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buf);
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  str(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVEfmt ");
  view.setUint32(16, 16, true); // PCM header size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  str(36, "data");
  view.setUint32(40, samples.length * 2, true);

  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

export const mmss = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
