import { describe, expect, it } from "vitest";
import {
  appendTranscript,
  boostQuietSpeech,
  cleanSegmentTexts,
  decodePcmToMono,
  decodeWav,
  encodeWav,
  formatClock,
  formatFinalTranscript,
  isLikelyHallucination,
  mixMono,
  parseWhisperTimestamp,
  resampleLinear,
  SpeechSegmenter,
} from "../src/shared/meeting-stt-core";

const W = 512;

/** Build a stream from [isSpeech, ms] runs; speech windows carry amplitude 0.5. */
function stream(runs: Array<[boolean, number]>): Float32Array {
  const parts: number[] = [];
  for (const [speech, ms] of runs) {
    const n = Math.round((ms / 1000) * 16000 / W) * W;
    for (let i = 0; i < n; i++) parts.push(speech ? 0.5 : 0);
  }
  return Float32Array.from(parts);
}

const energyVad = (win: Float32Array) => (win[0]! > 0.1 ? 1 : 0);

describe("SpeechSegmenter", () => {
  it("closes an utterance after the trailing silence", () => {
    const seg = new SpeechSegmenter(energyVad);
    const out = seg.push(stream([[false, 1000], [true, 1500], [false, 800]]));
    expect(out).toHaveLength(1);
    const s = out[0]!;
    // starts ~pre-roll before onset (1000 ms - 250 ms)
    expect(s.startSample / 16000).toBeGreaterThan(0.7);
    expect(s.startSample / 16000).toBeLessThan(1.0);
    expect(s.samples.length / 16000).toBeGreaterThan(1.5);
  });

  it("splits on pauses and works across arbitrary chunk sizes", () => {
    const seg = new SpeechSegmenter(energyVad);
    const all = stream([[true, 1200], [false, 700], [true, 900], [false, 700]]);
    const out = [];
    for (let i = 0; i < all.length; i += 1000) {
      out.push(...seg.push(all.subarray(i, i + 1000)));
    }
    expect(out).toHaveLength(2);
    expect(out[1]!.startSample).toBeGreaterThan(out[0]!.startSample);
  });

  it("caps long monologues at maxSegmentMs", () => {
    const seg = new SpeechSegmenter(energyVad, { maxSegmentMs: 3000 });
    const out = seg.push(stream([[true, 7000]]));
    expect(out.length).toBe(2);
    for (const s of out) expect(s.samples.length / 16000).toBeLessThanOrEqual(3.05);
  });

  it("cuts long speech at a short pause once past softMaxMs", () => {
    const seg = new SpeechSegmenter(energyVad);
    // 4 s of speech, a 200 ms breath, more speech: the breath alone closes it
    const out = seg.push(stream([[true, 4000], [false, 200], [true, 1000]]));
    expect(out).toHaveLength(1);
    expect(out[0]!.samples.length / 16000).toBeLessThan(4.6);
    // ...while the same breath early in an utterance does not
    const early = new SpeechSegmenter(energyVad);
    expect(early.push(stream([[true, 1000], [false, 200], [true, 1000]]))).toHaveLength(0);
  });

  it("cuts an unbroken monologue at its quietest recent window", () => {
    // prob = amplitude; one 64 ms dip (0.3) at 4.5 s inside 7 s of speech
    const runs: number[] = [];
    const push = (amp: number, ms: number) => {
      const n = Math.round((ms / 1000) * 16000 / W) * W;
      for (let i = 0; i < n; i++) runs.push(amp);
    };
    push(0.9, 4500);
    push(0.3, 64);
    push(0.9, 2500);
    const seg = new SpeechSegmenter((w) => w[0]!, { maxSegmentMs: 6000 });
    const out = seg.push(Float32Array.from(runs));
    expect(out).toHaveLength(1);
    const cutSec = out[0]!.samples.length / 16000;
    expect(cutSec).toBeGreaterThan(4.4);
    expect(cutSec).toBeLessThan(4.7);
    // the remainder stays open and comes out on flush, starting at the cut
    const tail = seg.flush()!;
    expect(tail.startSample).toBe(out[0]!.samples.length);
  });

  it("drops blips shorter than minSpeechMs", () => {
    const seg = new SpeechSegmenter(energyVad);
    expect(seg.push(stream([[true, 64], [false, 1000]]))).toHaveLength(0);
  });

  it("flush returns the in-progress utterance", () => {
    const seg = new SpeechSegmenter(energyVad);
    expect(seg.push(stream([[true, 1000]]))).toHaveLength(0);
    expect(seg.speaking).toBe(true);
    const tail = seg.flush();
    expect(tail).not.toBeNull();
    expect(seg.speaking).toBe(false);
  });
});

describe("hallucination filter", () => {
  it("drops stock phrases only when they are the whole segment", () => {
    expect(isLikelyHallucination(" 감사합니다.")).toBe(true);
    expect(isLikelyHallucination("시청해 주셔서 감사합니다!")).toBe(true);
    expect(isLikelyHallucination(" -")).toBe(true);
    expect(isLikelyHallucination("*끝*")).toBe(true);
    expect(isLikelyHallucination("도와주셔서 감사합니다")).toBe(false);
    expect(isLikelyHallucination("예산을 논의하겠습니다.")).toBe(false);
  });

  it("cleanSegmentTexts joins kept texts", () => {
    expect(cleanSegmentTexts([" 안녕하세요.", " -", "  오늘   회의 "])).toBe(
      "안녕하세요. 오늘 회의"
    );
  });
});

describe("transcript formatting", () => {
  it("parses whisper.cpp timestamps", () => {
    expect(parseWhisperTimestamp("00:01:04,780")).toBeCloseTo(64.78);
    expect(parseWhisperTimestamp("01:00:00.5")).toBeCloseTo(3600.5);
    expect(parseWhisperTimestamp("bad")).toBe(0);
  });

  it("formats clock", () => {
    expect(formatClock(4.9)).toBe("0:04");
    expect(formatClock(3725)).toBe("1:02:05");
  });

  it("formats final transcript with offset and filters noise", () => {
    const text = formatFinalTranscript(
      [
        { start: "00:00:00,000", text: " 안녕하세요." },
        { start: "00:00:04,780", text: " 감사합니다." },
        { start: "00:00:08,140", text: " 다음 안건입니다." },
      ],
      60
    );
    expect(text).toBe("(1:00) 안녕하세요.\n(1:08) 다음 안건입니다.");
  });

  it("appendTranscript keeps one newline between blocks", () => {
    expect(appendTranscript("", "a")).toBe("a\n");
    expect(appendTranscript("a\n\n", "b")).toBe("a\nb\n");
    expect(appendTranscript("a", "  ")).toBe("a");
  });
});

describe("audio helpers", () => {
  it("wav round-trips", () => {
    const src = Float32Array.from([0, 0.5, -0.5, 1, -1]);
    const wav = encodeWav(src, 16000);
    const back = decodeWav(wav)!;
    expect(back.sampleRate).toBe(16000);
    expect(back.samples.length).toBe(5);
    for (let i = 0; i < src.length; i++) {
      expect(back.samples[i]!).toBeCloseTo(src[i]!, 3);
    }
  });

  it("decodeWav rejects non-wav", () => {
    expect(decodeWav(new Uint8Array(100))).toBeNull();
  });

  it("decodes interleaved stereo float to mono", () => {
    const f = new Float32Array([0.2, 0.4, -1, 1]);
    const mono = decodePcmToMono(new Uint8Array(f.buffer), {
      channels: 2,
      bits: 32,
      isFloat: true,
    });
    expect(Array.from(mono).map((v) => +v.toFixed(3))).toEqual([0.3, 0]);
  });

  it("resamples 48k → 16k to a third of the length", () => {
    expect(resampleLinear(new Float32Array(4800), 48000, 16000).length).toBe(1600);
  });

  it("mixMono clips", () => {
    expect(Array.from(mixMono(Float32Array.from([0.8]), Float32Array.from([0.8])))).toEqual([1]);
  });
});

describe("boostQuietSpeech", () => {
  const tone = (amp: number, seconds: number) =>
    Float32Array.from({ length: seconds * 16000 }, (_, i) => amp * Math.sin(i * 0.1));
  const rms = (a: Float32Array) => Math.sqrt(a.reduce((n, v) => n + v * v, 0) / a.length);

  it("lifts quiet speech without touching the input", () => {
    const quiet = tone(0.03, 2);
    const before = quiet.slice();
    expect(rms(boostQuietSpeech(quiet))).toBeCloseTo(0.1, 2);
    expect(quiet).toEqual(before);
  });

  it("leaves loud speech and silence alone", () => {
    const loud = tone(0.8, 2);
    expect(boostQuietSpeech(loud)).toEqual(loud);
    const silence = new Float32Array(16000);
    expect(boostQuietSpeech(silence)).toEqual(silence);
    expect(boostQuietSpeech(new Float32Array(0))).toHaveLength(0);
  });

  it("lifts a quiet speaker next to a loud one and never clips", () => {
    const pcm = new Float32Array(16000 * 8);
    pcm.set(tone(0.8, 4), 0);
    pcm.set(tone(0.03, 4), 16000 * 4);
    const out = boostQuietSpeech(pcm);
    expect(rms(out.subarray(16000 * 5))).toBeGreaterThan(0.09);
    expect(out.every((v) => Math.abs(v) <= 0.95)).toBe(true);
  });
});
