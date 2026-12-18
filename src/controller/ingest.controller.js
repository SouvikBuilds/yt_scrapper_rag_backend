import { downloadPlaylistAudio } from "../services/audio.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import { transCribeVideoId } from "../services/transcriber.js";
import { getPlaylistId, getVideos } from "../services/youtube.js";
import { makeChunks } from "../services/chunker.js";
import { ensureCollection, hasVideo, saveChunks } from "../services/vectorStore.js";

// Ingesting a playlist can take hours on Groq's free tier (1800 audio-seconds
// per hour), far longer than an HTTP request should stay open. So POST /ingest
// starts a background job and returns at once; GET /ingest/:playlistId reports
// its progress. Jobs live in memory: a server restart forgets them, but cached
// audio and transcripts mean re-ingesting resumes where it stopped. Videos that
// already have chunks in Qdrant are skipped, so they are never re-transcribed.
const jobs = new Map();

const runIngest = async (job, playlistUrl) => {
  try {
    job.stage = "fetching";
    const videos = await getVideos(job.playlistId);
    const titleOf = Object.fromEntries(videos.map((v) => [v.videoId, v.title]));

    job.stage = "downloading";
    const videoIds = await downloadPlaylistAudio(playlistUrl);
    job.total = videoIds.length;
    await ensureCollection();

    job.stage = "transcribing";
    for (const videoId of videoIds) {
      job.current = { videoId, title: titleOf[videoId] || "Untitled" };
      try {
        if (await hasVideo(job.playlistId, videoId)) {
          job.done += 1;
          job.skipped += 1;
          console.log(`Video ${job.done}/${job.total}: ${videoId} already in Qdrant, skipped`);
          continue;
        }

        const transcribed = await transCribeVideoId(videoId, {
          onWait: (until) => {
            job.waitingUntil = until;
          },
        });

        const chunks = makeChunks(videoId, transcribed.segments);
        const saved = await saveChunks(chunks, {
          playlistId: job.playlistId,
          title: titleOf[videoId] || "Untitled",
        });

        job.totalChunks += saved;
        job.done += 1;
        console.log(`Video ${job.done}/${job.total}: saved ${saved} chunks`);
      } catch (error) {
        console.log("Failed to ingest:", videoId, error.message);
        job.failed.push({ videoId, error: error.message });
      }
    }

    job.status = "done";
    job.message = job.failed.length
      ? "Playlist ingested with some failures"
      : "Playlist ingested";
  } catch (error) {
    console.log("Error while ingesting playlist:", error);
    job.status = "error";
    job.message = error.message || "Error while ingesting playlist";
  } finally {
    job.stage = null;
    job.current = null;
    job.waitingUntil = null;
    job.finishedAt = Date.now();
  }
};

const startIngest = async (req, res) => {
  const { playlistUrl } = req.body;
  if (!playlistUrl) {
    throw new ApiError(400, "Playlist Url required");
  }

  let playlistId;
  try {
    playlistId = getPlaylistId(playlistUrl);
  } catch {
    playlistId = null;
  }
  if (!playlistId) {
    throw new ApiError(400, "Invalid playlist link");
  }

  // Don't start a second job for a playlist that's already being ingested
  const existing = jobs.get(playlistId);
  if (existing?.status === "running") {
    return res
      .status(202)
      .json(new ApiResponse(202, existing, "Ingest already in progress"));
  }

  const job = {
    playlistId,
    status: "running",
    stage: "starting",
    total: 0,
    done: 0,
    totalChunks: 0,
    skipped: 0,
    failed: [],
    current: null,
    waitingUntil: null,
    message: "",
    startedAt: Date.now(),
    finishedAt: null,
  };
  jobs.set(playlistId, job);
  runIngest(job, playlistUrl); // not awaited: runs in the background

  return res.status(202).json(new ApiResponse(202, job, "Ingest started"));
};

export const getIngestStatus = async (req, res) => {
  const job = jobs.get(req.params.playlistId);
  if (!job) {
    throw new ApiError(404, "No ingest job for this playlist");
  }
  return res.status(200).json(new ApiResponse(200, job, job.status));
};

export default startIngest;
