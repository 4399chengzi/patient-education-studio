import { useCallback, useEffect, useRef, useState } from "react";
import { capabilityClient } from "@lark-apaas/client-toolkit";
import { logger } from "@lark-apaas/client-toolkit/logger";
import type { PatientEducationVideoSubtitleSpeechToTextOneOutput } from "@shared/plugin-types";

/** 语音识别插件实例：与分镜字幕识别共用同一个实例。 */
const PLUGIN_INSTANCE_ID = "patient_education_video_subtitle_speech_to_text_1";
const ACTION_KEY = "speechToText";
/** 单次语音输入最长录音时间，到点自动停止并送去识别。 */
const MAX_SECONDS = 60;
/** 低于这个时长视为误触，不送识别。 */
const MIN_SECONDS = 0.6;
/** 识别用采样率：16kHz 单声道足够语音识别，体积也小。 */
const TARGET_RATE = 16000;
/** 录音态波形竖条数量。 */
const WAVE_BARS = 5;
/** 波形与时长刷新间隔（ms）：够顺滑，又不至于把聊天组件拖成高帧率重渲染。 */
const METER_INTERVAL = 80;
const IDLE_BAR = 0.18;

const idleLevels = (): number[] => new Array<number>(WAVE_BARS).fill(IDLE_BAR);

export type VoiceState = "idle" | "recording" | "transcribing";

interface VoiceInputOptions {
  onText: (text: string) => void;
  onError: (message: string) => void;
}

export interface VoiceInput {
  state: VoiceState;
  supported: boolean;
  /** 录音已进行秒数（录音态显示 mm:ss）。 */
  seconds: number;
  /** 录音实时音量，每个元素 0–1，驱动录音态波形。 */
  levels: number[];
  toggle: () => void;
  /** 停止录音并送去识别。 */
  stop: () => void;
  /** 取消录音：丢弃本次录音，不识别、不回填。 */
  cancel: () => void;
}

const isSupported = (): boolean =>
  typeof window !== "undefined"
  && typeof window.MediaRecorder !== "undefined"
  && typeof window.AudioContext !== "undefined"
  && typeof window.OfflineAudioContext !== "undefined"
  && Boolean(navigator.mediaDevices?.getUserMedia);

function describe(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  try {
    return JSON.stringify(error).slice(0, 120);
  } catch {
    return "未知错误";
  }
}

/** 16 位单声道 PCM 的 WAV：插件只收 raw/wav/mp3/ogg，浏览器录音的 webm/mp4 需要先转成它。 */
function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const writeText = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return new Blob([bytes], { type: "audio/wav" });
}

function decodeAudio(context: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    context.decodeAudioData(data, resolve, reject);
  });
}

/** 录音 Blob → 16kHz 单声道 WAV 的具名 File（插件按文件名后缀判断格式）。 */
async function toWavFile(blob: Blob): Promise<File> {
  const context = new AudioContext();
  try {
    const decoded = await decodeAudio(context, await blob.arrayBuffer());
    const frames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
    const offline = new OfflineAudioContext(1, frames, TARGET_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    const wav = encodeWav(rendered.getChannelData(0), TARGET_RATE);
    return new File([wav], `voice-${Date.now()}.wav`, { type: "audio/wav" });
  } finally {
    void context.close();
  }
}

/**
 * 语音输入：浏览器录音 → 转 WAV → 语音识别插件 → 回填文字。
 * 不依赖浏览器自带的云端识别，失败时一律给出可读原因。
 */
export function useVoiceInput({ onText, onError }: VoiceInputOptions): VoiceInput {
  const [state, setState] = useState<VoiceState>("idle");
  const [supported] = useState<boolean>(isSupported);
  const [seconds, setSeconds] = useState<number>(0);
  const [levels, setLevels] = useState<number[]>(idleLevels);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const meterRef = useRef<number | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const discardRef = useRef<boolean>(false);
  const attemptRef = useRef<number>(0);
  const startedAtRef = useRef<number>(0);
  const stateRef = useRef<VoiceState>("idle");
  const handlersRef = useRef<VoiceInputOptions>({ onText, onError });

  useEffect(() => {
    handlersRef.current = { onText, onError };
  }, [onText, onError]);

  const cleanup = useCallback((): void => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const recorder = recorderRef.current;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
    streamRef.current?.getTracks().forEach((track: MediaStreamTrack) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    if (meterRef.current !== null) {
      window.clearInterval(meterRef.current);
      meterRef.current = null;
    }
    analyserRef.current?.disconnect();
    analyserRef.current = null;
    const audio = audioRef.current;
    audioRef.current = null;
    if (audio) void audio.close().catch(() => undefined);
  }, []);

  const stop = useCallback((): void => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }, []);

  /** 取消录音：立即停止麦克风与计时器，丢弃本次录音，不识别、不回填。 */
  const cancel = useCallback((): void => {
    attemptRef.current += 1;
    discardRef.current = true;
    cleanup();
    setLevels(idleLevels());
    setSeconds(0);
    stateRef.current = "idle";
    setState("idle");
  }, [cleanup]);

  /** 录音音量采样：时域幅度转 0–1，同时刷新录音时长。 */
  const attachMeter = useCallback((stream: MediaStream): void => {
    try {
      const context = new AudioContext();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);
      audioRef.current = context;
      analyserRef.current = analyser;
      void context.resume().catch(() => undefined);
      let previous: number[] = [];
      let lastSecond = -1;
      meterRef.current = window.setInterval(() => {
        const node = analyserRef.current;
        if (!node) return;
        const data = new Uint8Array(node.fftSize);
        node.getByteTimeDomainData(data);
        const size = Math.max(1, Math.floor(data.length / WAVE_BARS));
        const bars: number[] = [];
        for (let bar = 0; bar < WAVE_BARS; bar += 1) {
          let sum = 0;
          for (let index = 0; index < size; index += 1) {
            const value = (data[bar * size + index] - 128) / 128;
            sum += value * value;
          }
          bars.push(Math.min(1, Math.sqrt(sum / size) * 3.4));
        }
        const moved = bars.some((value: number, index: number) => Math.abs(value - (previous[index] ?? -1)) > 0.04);
        previous = bars;
        if (moved) setLevels(bars);
        const next = Math.floor(Math.max(0, (Date.now() - startedAtRef.current) / 1000));
        if (next !== lastSecond) {
          lastSecond = next;
          setSeconds(next);
        }
      }, METER_INTERVAL);
    } catch (error) {
      logger.warn("无法读取录音波形", error);
    }
  }, []);

  const finish = useCallback(async (chunks: BlobPart[], mimeType: string, attempt: number): Promise<void> => {
    if (attempt !== attemptRef.current) {
      cleanup();
      return;
    }
    const elapsed = (Date.now() - startedAtRef.current) / 1000;
    const discarded = discardRef.current;
    discardRef.current = false;
    cleanup();
    setLevels(idleLevels());
    setSeconds(0);
    if (discarded || attempt !== attemptRef.current) {
      stateRef.current = "idle";
      setState("idle");
      return;
    }
    if (elapsed < MIN_SECONDS) {
      stateRef.current = "idle";
      setState("idle");
      handlersRef.current.onError("录音太短，请说完一句话再点一次停止");
      return;
    }
    stateRef.current = "transcribing";
    setState("transcribing");
    try {
      const file = await toWavFile(new Blob(chunks, { type: mimeType || "audio/webm" }));
      if (attempt !== attemptRef.current) return;
      const result = await capabilityClient
        .load(PLUGIN_INSTANCE_ID)
        .call<PatientEducationVideoSubtitleSpeechToTextOneOutput>(ACTION_KEY, { audio_file: [file] });
      if (attempt !== attemptRef.current) return;
      const text = (result?.text ?? "").trim();
      if (text) handlersRef.current.onText(text);
      else handlersRef.current.onError("没有识别到语音，请靠近麦克风再说一次");
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      logger.error("语音识别失败", error);
      handlersRef.current.onError(`语音识别失败：${describe(error)}`);
    } finally {
      if (attempt === attemptRef.current) {
        stateRef.current = "idle";
        setState("idle");
      }
    }
  }, [cleanup]);

  const start = useCallback(async (): Promise<void> => {
    const attempt = ++attemptRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (attempt !== attemptRef.current) {
        stream.getTracks().forEach((track: MediaStreamTrack) => track.stop());
        return;
      }
      const recorder = new MediaRecorder(stream);
      discardRef.current = false;
      setSeconds(0);
      setLevels(idleLevels());
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        void finish(chunks, recorder.mimeType, attempt);
      };
      streamRef.current = stream;
      recorderRef.current = recorder;
      startedAtRef.current = Date.now();
      recorder.start();
      stateRef.current = "recording";
      setState("recording");
      timerRef.current = window.setTimeout(() => stop(), MAX_SECONDS * 1000);
      attachMeter(stream);
    } catch (error) {
      if (attempt !== attemptRef.current) return;
      cleanup();
      stateRef.current = "idle";
      setState("idle");
      logger.error("无法开始录音", error);
      const name = error instanceof DOMException ? error.name : "";
      if (name === "NotAllowedError") {
        handlersRef.current.onError("麦克风权限被拒绝，请在浏览器地址栏允许麦克风后重试");
      } else if (name === "NotFoundError") {
        handlersRef.current.onError("没有检测到可用的麦克风");
      } else {
        handlersRef.current.onError(`无法开始录音：${describe(error)}`);
      }
    }
  }, [attachMeter, cleanup, finish, stop]);

  const toggle = useCallback((): void => {
    if (!supported) {
      handlersRef.current.onError("当前浏览器不支持录音，无法使用语音输入");
      return;
    }
    if (stateRef.current === "recording") {
      stop();
      return;
    }
    if (stateRef.current === "idle") void start();
  }, [start, stop, supported]);

  useEffect(() => () => {
    attemptRef.current += 1;
    cleanup();
  }, [cleanup]);

  return { state, supported, seconds, levels, toggle, stop, cancel };
}
