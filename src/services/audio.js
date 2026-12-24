import "../config/envConfig.js"; // loads .env before the settings below
import fs from "fs";
import path from "path";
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

// Optional YouTube login, for "Sign in to confirm you're not a bot" errors.
// A cookies.txt file (servers) wins over reading a local browser's cookies.
function cookieOptions() {
  const file = process.env.YT_COOKIES_FILE?.trim();
  const browser = process.env.YT_COOKIES_FROM_BROWSER?.trim();
  if (file) return { cookies: path.resolve(file) };
  if (browser) return { cookiesFromBrowser: browser };
  return {};
}

// Pause between downloads, so long playlists look less like a bot.
const delaySetting = Number(process.env.YT_DOWNLOAD_DELAY_MS?.trim() || 3000);
const DOWNLOAD_DELAY_MS = delaySetting >= 0 ? delaySetting : 3000;

const YTDL_OPTIONS = {
  ...cookieOptions(),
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

// YouTube has flagged this IP/session: every further request fails the same way
// and can prolong the block. (YouTube's message uses a curly apostrophe.)
const isBotCheck = (msg) => /confirm you.re not a bot/i.test(msg);

// Download audio for these videos (ones already on disk are skipped).
// After a bot check, stops requesting new ones but still converts local files.
export async function downloadAudio(videoIds) {
  let requested = false;
  let blocked = false;
  let notAttempted = 0;
  for (const videoId of videoIds) {
    const existing = existingAudio(videoId);
    if (existing && (!CONVERT_TO_MP3 || existing.endsWith(".mp3"))) continue;

    try {
      if (existing) {
        convertToMp3(videoId, existing);
        console.log(`Converted ${videoId} to mp3`);
        continue;
      }
      if (blocked) {
        notAttempted += 1;
        continue;
      }
      // Wait before every download but the first, adding up to 50% at random.
      if (requested) await sleep(DOWNLOAD_DELAY_MS * (1 + Math.random() / 2));
      requested = true;
      await downloadOne(videoId);
      console.log(`Downloaded ${videoId}`);
    } catch (err) {
      console.error(`Skipped ${videoId}: ${err.message}`);
      if (isBotCheck(err.message)) {
        blocked = true;
        console.error(
          "YouTube bot check: stopping downloads. Refresh the YouTube login " +
            "(YT_COOKIES_FILE or YT_COOKIES_FROM_BROWSER), then ingest again.",
        );
      }
    }
  }
  if (notAttempted) {
    console.error(`${notAttempted} more videos not attempted (bot check)`);
  }

  return videoIds;
}
