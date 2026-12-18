import groqClient from "../config/groq.js";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const run = promisify(execFile);
const model = process.env.WHISPER_MODEL || "whisper-large-v3";

// Groq bills Whisper by audio DURATION (seconds), not file size, so bitrate
// doesn't help with the hourly limit. Speeding audio up (WHISPER_SPEED=1.5)
// costs fewer seconds and timestamps are scaled back, BUT in testing on these
// Hindi lectures whisper-large-v3 at 1.5x silently skipped ~20 s of speech in
// a 90 s clip. So it's off by default; only enable it if you accept gaps.
const SPEED = Math.min(
  2,
  Math.max(1, Number(process.env.WHISPER_SPEED) || 1),
);

// Groq's free tier allows 1800 seconds of audio per HOUR (ASPH), and rejects
// any single request longer than that outright (413). Sending 10-minute parts
// keeps every request well under the cap, so the only thing left to do when
// the hourly budget runs out is wait for it to refill.
const PART_SECONDS = 600;
const MAX_RATE_LIMIT_RETRIES = 10;

const AUDIO_DIR = path.resolve("data/audio");
const TRANSCRIPT_DIR = path.resolve("data/transcripts");
fs.mkdirSync(TRANSCRIPT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Groq SDK error -> { limit, requested, retryAfter } if it's an audio rate limit
const parseRateLimit = (error) => {
  const body = error?.error?.error;
  if (body?.code !== "rate_limit_exceeded") return null;
  const msg = body.message || "";
  const limit = Number(msg.match(/Limit (\d+)/)?.[1]);
  const requested = Number(msg.match(/Requested (\d+)/)?.[1]);
  const header = error.headers?.get?.("retry-after");
  const retryAfter = Number(header) || 60;
  return { limit, requested, retryAfter };
};

// one Groq call for one file. Timestamps come back in sped-up time: multiply
// by SPEED to get original time, then shift by `offset` (original seconds).
// Waits out rate limits (as long as Groq's retry-after says) and retries.
const transcribeFile = async (filePath, offset = 0, onWait) => {
  for (let attempt = 1; ; attempt++) {
    try {
      const transcription = await groqClient.audio.transcriptions.create({
        file: fs.createReadStream(filePath),
        model,
        response_format: "verbose_json",
        temperature: 0,
        language: "hi",
      });
      return transcription.segments.map((s) => ({
        start: s.start * SPEED + offset,
        end: s.end * SPEED + offset,
        text: s.text.trim(),
      }));
    } catch (error) {
      const rl = parseRateLimit(error);
      if (!rl || attempt > MAX_RATE_LIMIT_RETRIES) throw error;

      // Waiting can't help a request bigger than the whole hourly budget
      if (rl.requested && rl.limit && rl.requested > rl.limit) {
        throw new Error(
          `Audio part (${rl.requested}s) exceeds Groq's hourly limit (${rl.limit}s); lower PART_SECONDS`,
        );
      }

      const waitSec = rl.retryAfter + 2;
      console.log(
        `Groq rate limit hit, waiting ${Math.ceil(waitSec / 60)} min before retrying ${path.basename(filePath)}`,
      );
      onWait?.(Date.now() + waitSec * 1000);
      await sleep(waitSec * 1000);
      onWait?.(null);
    }
  }
};

// cut audio into parts of PART_SECONDS (of sped-up audio) with ffmpeg.
// Each part covers PART_SECONDS * SPEED seconds of the original video.
const splitAudio = async (audioPath, videoId) => {
  const partsDir = path.join(AUDIO_DIR, `${videoId}_parts`);
  fs.rmSync(partsDir, { recursive: true, force: true });
  fs.mkdirSync(partsDir, { recursive: true });
  await run(process.env.FFMPEG_PATH || "ffmpeg", [
    "-y",
    "-loglevel",
    "error",
    "-i",
    audioPath,
    "-f",
    "segment",
    "-segment_time",
    String(PART_SECONDS),
    ...(SPEED === 1
      ? ["-c", "copy"]
      : ["-filter:a", `atempo=${SPEED}`, "-ac", "1", "-c:a", "libmp3lame", "-b:a", "32k"]),
    path.join(partsDir, "part_%03d.mp3"),
  ]);
  const parts = fs
    .readdirSync(partsDir)
    .filter((f) => f.endsWith(".mp3"))
    .sort()
    .map((f) => path.join(partsDir, f));
  return { partsDir, parts };
};

/**
 * Transcribe one video. Each 10-minute part's transcript is cached as soon as
 * it's done, so if ingest stops midway (rate limit, crash, restart) the next
 * run picks up from the first unfinished part instead of starting over.
 *
 * options.onWait(untilMs | null) is called while waiting on Groq's rate limit.
 * options.fresh: drop this video's cached transcript and parts first, so it is
 * transcribed again from the audio (e.g. after switching Whisper models).
 */
export const transCribeVideoId = async (videoId, { onWait, fresh = false } = {}) => {
  const audioPath = path.join(AUDIO_DIR, `${videoId}.mp3`);
  const transcriptPath = path.join(TRANSCRIPT_DIR, `${videoId}.json`);
  const partCacheDir = path.join(TRANSCRIPT_DIR, `${videoId}_parts`);

  if (fresh) {
    fs.rmSync(transcriptPath, { force: true });
    fs.rmSync(partCacheDir, { recursive: true, force: true });
  }

  if (fs.existsSync(transcriptPath)) {
    return JSON.parse(fs.readFileSync(transcriptPath, "utf-8"));
  }
  if (!fs.existsSync(audioPath)) {
    throw new Error(`Audio not downloaded for ${videoId}`);
  }

  fs.mkdirSync(partCacheDir, { recursive: true });

  try {
    const { partsDir, parts } = await splitAudio(audioPath, videoId);
    console.log(
      `${videoId}: ${parts.length} part(s), model ${model}, speed ${SPEED}x`,
    );
    const segments = [];

    for (let i = 0; i < parts.length; i++) {
      // speed is part of the name: parts cut at another speed cover other times
      const cachePath = path.join(
        partCacheDir,
        SPEED === 1 ? `part_${i}.json` : `part_${i}_x${SPEED}.json`,
      );
      let partSegments;

      if (fs.existsSync(cachePath)) {
        partSegments = JSON.parse(fs.readFileSync(cachePath, "utf-8"));
      } else {
        partSegments = await transcribeFile(
          parts[i],
          i * PART_SECONDS * SPEED,
          onWait,
        );
        fs.writeFileSync(cachePath, JSON.stringify(partSegments));
        console.log(`${videoId}: part ${i + 1}/${parts.length} transcribed`);
      }
      segments.push(...partSegments);
    }

    fs.writeFileSync(
      transcriptPath,
      JSON.stringify({ videoId, segments }, null, 2),
    );
    fs.rmSync(partsDir, { recursive: true, force: true });
    fs.rmSync(partCacheDir, { recursive: true, force: true });
    return { videoId, segments };
  } catch (error) {
    console.log(`Error while transcribing ${videoId}:`, error.message);
    throw error;
  }
};
