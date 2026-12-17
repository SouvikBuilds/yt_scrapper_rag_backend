import fs from "fs";
import path from "path";
import { getPlaylistId, getVideos } from "./youtube.js";
import youtubeDl from "youtube-dl-exec";
import { execFileSync } from "child_process";

const AUDIO_DIR = path.resolve("data/audio");
fs.mkdirSync(AUDIO_DIR, { recursive: true });

// YouTube 403s some stream URLs at random, sometimes several times in a row;
// each retry re-runs yt-dlp, which fetches a fresh URL.
const MAX_ATTEMPTS = 5;

// Converting to mp3 needs ffmpeg (brew install ffmpeg, or set FFMPEG_PATH).
// Without it, keep the audio in its native container (m4a/webm) rather than
// failing: the download itself does not need ffmpeg.
function hasFfmpeg() {
  try {
    execFileSync(process.env.FFMPEG_PATH || "ffmpeg", ["-version"], {
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}
const CONVERT_TO_MP3 = hasFfmpeg();
if (!CONVERT_TO_MP3) {
  console.warn("ffmpeg not found: saving audio as m4a/webm instead of mp3.");
}

const YTDL_OPTIONS = {
  // YouTube now requires a JS runtime to solve its player challenges. yt-dlp
  // only looks for deno by default; point it at the Node binary running this
  // process. Without this, the stream URLs it gets back often return 403.
  jsRuntimes: `node:${process.execPath}`,
  // Prefer plain m4a over HTTPS; fall back to any audio, then any format.
  format: "ba[ext=m4a]/ba/b",
  ...(CONVERT_TO_MP3 && {
    extractAudio: true,
    audioFormat: "mp3",
    audioQuality: "32K",
    postprocessorArgs: "ffmpeg:-ac 1",
  }),
  ...(process.env.FFMPEG_PATH && { ffmpegLocation: process.env.FFMPEG_PATH }),
  retries: 5,
  fragmentRetries: 5,
  noWarnings: true,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";

// A finished download for this video, whatever its extension (skips .part).
function existingAudio(videoId) {
  const prefix = `${videoId}.`;
  return fs
    .readdirSync(AUDIO_DIR)
    .find((f) => f.startsWith(prefix) && !/\.(part|ytdl|temp)$/.test(f));
}

// Turn an earlier m4a/webm download into mp3 (same settings as yt-dlp's
// extractAudio), then drop the original, so it isn't downloaded again.
function convertToMp3(videoId, file) {
  const src = path.join(AUDIO_DIR, file);
  const dest = path.join(AUDIO_DIR, `${videoId}.mp3`);
  const tmp = `${dest}.temp`;
  execFileSync(
    FFMPEG,
    [
      "-y",
      "-loglevel",
      "error",
      "-i",
      src,
      "-vn",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "32k",
      "-f",
      "mp3",
      tmp,
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  fs.renameSync(tmp, dest);
  fs.unlinkSync(src);
}

async function downloadOne(videoId) {
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const output = path.join(AUDIO_DIR, `${videoId}.%(ext)s`);

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      await youtubeDl(url, { ...YTDL_OPTIONS, output });
      return;
    } catch (err) {
      const msg = err.stderr || err.message;
      // 403s are often transient (expired/throttled stream URL): retry fresh.
      if (attempt < MAX_ATTEMPTS && /403|Forbidden/i.test(msg)) {
        await sleep(5000 * attempt); // 5s, 10s, 15s, 20s
        continue;
      }
      throw new Error(msg.trim().split("\n").pop());
    }
  }
}

export async function downloadPlaylistAudio(playlistUrl) {
  const videos = await getVideos(getPlaylistId(playlistUrl));
  // A playlist can list the same video more than once: keep each ID once,
  // so it is downloaded, transcribed and counted only once.
  const videoIds = [...new Set(videos.map((v) => v.videoId))];

  for (const videoId of videoIds) {
    const existing = existingAudio(videoId);
    if (existing && (!CONVERT_TO_MP3 || existing.endsWith(".mp3"))) continue;

    try {
      if (existing) {
        convertToMp3(videoId, existing);
        console.log(`Converted ${videoId} to mp3`);
        continue;
      }
      await downloadOne(videoId);
      console.log(`Downloaded ${videoId}`);
    } catch (err) {
      console.error(`Skipped ${videoId}: ${err.message}`);
    }
  }

  return videoIds;
}
