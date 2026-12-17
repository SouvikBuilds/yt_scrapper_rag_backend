import groqClient from "../config/groq.js";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const run = promisify(execFile);
const model = "whisper-large-v3";
const MAX_BYTES = 24 * 1024 * 1024; // stay under Groq's 25 MB
const PART_SECONDS = 1200; // 20-minute parts

const AUDIO_DIR = path.resolve("data/audio");
const TRANSCRIPT_DIR = path.resolve("data/transcripts");
fs.mkdirSync(TRANSCRIPT_DIR, { recursive: true });

// one Groq call for one file; shifts timestamps by `offset` seconds
const transcribeFile = async (filePath, offset = 0) => {
  const transcription = await groqClient.audio.transcriptions.create({
    file: fs.createReadStream(filePath),
    model,
    response_format: "verbose_json",
    temperature: 0,
    language: "hi",
  });
  return transcription.segments.map((s) => ({
    start: s.start + offset,
    end: s.end + offset,
    text: s.text.trim(),
  }));
};

// cut big audio into 20-min parts with ffmpeg, return sorted part paths
const splitAudio = async (audioPath, videoId) => {
  const partsDir = path.join(AUDIO_DIR, `${videoId}_parts`);
  fs.mkdirSync(partsDir, { recursive: true });
  await run("ffmpeg", [
    "-y",
    "-i",
    audioPath,
    "-f",
    "segment",
    "-segment_time",
    String(PART_SECONDS),
    "-c",
    "copy",
    path.join(partsDir, "part_%03d.mp3"),
  ]);
  const parts = fs
    .readdirSync(partsDir)
    .sort()
    .map((f) => path.join(partsDir, f));
  return { partsDir, parts };
};

export const transCribeVideoId = async (videoId) => {
  const audioPath = path.join(AUDIO_DIR, `${videoId}.mp3`);
  const transcriptPath = path.join(TRANSCRIPT_DIR, `${videoId}.json`);

  if (fs.existsSync(transcriptPath)) {
    return JSON.parse(fs.readFileSync(transcriptPath, "utf-8"));
  }

  try {
    let segments = [];

    if (fs.statSync(audioPath).size <= MAX_BYTES) {
      segments = await transcribeFile(audioPath);
    } else {
      console.log(`${videoId} is over 24 MB, splitting...`);
      const { partsDir, parts } = await splitAudio(audioPath, videoId);
      for (let i = 0; i < parts.length; i++) {
        const partSegments = await transcribeFile(parts[i], i * PART_SECONDS);
        segments.push(...partSegments);
      }
      fs.rmSync(partsDir, { recursive: true, force: true });
    }

    fs.writeFileSync(
      transcriptPath,
      JSON.stringify({ videoId, segments }, null, 2),
    );
    return { videoId, segments };
  } catch (error) {
    console.log("Error while transcription: ", error);
    throw error;
  }
};
