import { downloadPlaylistAudio } from "../services/audio.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import { transCribeVideoId } from "../services/transcriber.js";
import { getPlaylistId, getVideos } from "../services/youtube.js";
import { makeChunks } from "../services/chunker.js"; 
import { ensureCollection, saveChunks } from "../services/vectorStore.js"; 

const startIngest = async (req, res) => {
  try {
    const { playlistUrl } = req.body;
    if (!playlistUrl) {
      throw new ApiError(400, "Playlist Url required");
    }

    const playlistId = getPlaylistId(playlistUrl);
    if (!playlistId) {
      throw new ApiError(400, "Invalid playlist link");
    }

    const videos = await getVideos(playlistId);
    const titleOf = Object.fromEntries(videos.map((v) => [v.videoId, v.title])); 

    const videoIds = await downloadPlaylistAudio(playlistUrl);
    await ensureCollection();

    const done = [];
    const failed = [];
    let totalChunks = 0; 

    for (const videoId of videoIds) {
      try {
        const transcribed = await transCribeVideoId(videoId);

        const chunks = makeChunks(videoId, transcribed.segments); 
        const saved = await saveChunks(chunks, {
          playlistId,
          title: titleOf[videoId] || "Untitled",
        });

        totalChunks += saved;
        done.push(videoId);
        console.log(
          `Video ${done.length}/${videoIds.length}: saved ${saved} chunks`,
        );
      } catch (error) {
        console.log("Failed to ingest:", videoId, error.message);
        failed.push({ videoId, error: error.message });
      }
    }

    return res
      .status(200)
      .json(
        new ApiResponse(
          200,
          { playlistId, done: done.length, totalChunks, failed },
          failed.length
            ? "Playlist ingested with some failures"
            : "Playlist ingested",
        ),
      );
  } catch (error) {
    console.log("Error while ingesting playlist:", error);
    if (error instanceof ApiError) throw error; 
    throw new ApiError(500, "Error while ingesting playlist");
  }
};

export default startIngest;
