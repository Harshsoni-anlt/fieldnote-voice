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
  /** Returns a finished 16 kHz mono WAV — no decode step needed. */
  stop: () => Promise<Blob>;
  cancel: () => void;
  /** 0..1, for a live level meter. Reading it costs nothing. */
  level: () => number;
};

/**
 * Ask for the mic and start capturing.
 *
 * This captures raw PCM through Web Audio rather than using MediaRecorder.
 * MediaRecorder produces a *streamed* container — webm/opus in Chrome, mp4 in
 * Safari — and those blobs frequently lack the duration and cue metadata that
 * `decodeAudioData` needs, so decoding a recording fails with "Could not read
 * that recording" even though the audio is perfectly fine. Taking the samples
 * straight off the graph removes the decode step entirely: we already have
 * Float32 PCM, so there is nothing to parse and nothing to fail.
 *
 * Uploads still go through decodeAudioData, which is the right tool there —
 * a file on disk is complete and well-formed.
 */
export async function startRecording(): Promise<Recorder> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      "This browser will not give access to a microphone. Chrome and Safari both " +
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

  const ctx = new AudioContext();
  // Safari suspends new contexts until a gesture; this call is already inside one.
  if (ctx.state === "suspended") await ctx.resume().catch(() => {});

  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);
  const meter = new Uint8Array(analyser.fftSize);

  const chunks: Float32Array[] = [];
  let total = 0;

  // ScriptProcessor is deprecated but is the one PCM tap that works in every
  // current browser including Safari. A voice note is short enough that running
  // on the main thread is not a problem.
  const BUF = 4096;
  const node = ctx.createScriptProcessor(BUF, 1, 1);
  node.onaudioprocess = (e) => {
    const input = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(input));
    total += input.length;
  };
  source.connect(node);
  // ScriptProcessor only fires while connected to a destination. Route it
  // through a silent gain node so nothing is played back to the room.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute);
  mute.connect(ctx.destination);

  const rate = ctx.sampleRate;
  const teardown = () => {
    try {
      node.disconnect();
      mute.disconnect();
      source.disconnect();
    } catch {
      /* already torn down */
    }
    stream.getTracks().forEach((t) => t.stop());
    ctx.close().catch(() => {});
  };

  return {
    level: () => {
      analyser.getByteTimeDomainData(meter);
      let peak = 0;
      for (let i = 0; i < meter.length; i++) peak = Math.max(peak, Math.abs(meter[i] - 128) / 128);
      return peak;
    },
    cancel: teardown,
    stop: async () => {
      teardown();
      const flat = new Float32Array(total);
      let at = 0;
      for (const c of chunks) {
        flat.set(c, at);
        at += c.length;
      }
      if (!flat.length) {
        throw new Error(
          "Nothing was captured from the microphone. Check the right input is " +
            "selected in system settings and try again.",
        );
      }
      return encodeWav(resample(flat, rate, TARGET_RATE), TARGET_RATE);
    },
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
