import { searchChunks } from "../services/vectorStore.js";
import ApiResponse from "../utils/ApiResponse.js";
import ApiError from "../utils/ApiError.js";
import { embedText } from "../services/embedder.js";
import { judgeChunks } from "../services/answer.js";
import { rewriteQuery } from "../services/queryRewriter.js";

const searchThresHold = 0.3;

export const searchDigest = async (req, res) => {
  try {
    const { query, playlistId } = req.body;
    if (!query || !playlistId) {
      throw new ApiError(400, "Query or playlistId is missing");
    }

    const queries = await rewriteQuery(query);

    // search every version in parallel
    const allHits = await Promise.all(
      queries.map(async (q) =>
        searchChunks(await embedText(q), playlistId, 20),
      ),
    );

    // merge: same chunk can come from several queries, keep its best score
    const best = new Map();
    for (const hit of allHits.flat()) {
      const prev = best.get(hit.id);
      if (!prev || hit.score > prev.score) best.set(hit.id, hit);
    }
    const searchResult = [...best.values()].sort((a, b) => b.score - a.score);

    if (searchResult.length === 0 || searchResult[0].score < searchThresHold) {
      return res.status(200).json(
        new ApiResponse(
          200,
          {
            covered: false,
            message: "Topic is not covered in this playlist",
          },
          "Searched topic is not covered in playlist",
        ),
      );
    }

    const filteredResult = searchResult.filter(
      (result) => result.score >= searchThresHold,
    );

    const kept = [];

    for (const result of filteredResult) {
      const videoId = result.payload.videoId;
      const start = result.payload.start;

      const sameVideo = kept.filter((res) => res.payload.videoId === videoId);
      if (sameVideo.length >= 2) {
        continue;
      }

      if (sameVideo.some((k) => Math.abs(k.payload.start - start) < 60))
        continue;

      kept.push(result);
      if (kept.length === 5) {
        break;
      }
    }

    const { picked, answer } = await judgeChunks(query, kept);

    if (picked.length === 0) {
      return res.status(200).json(
        new ApiResponse(
          200,
          {
            covered: false,
            message: "Topic is not covered in this playlist",
          },
          "Searched topic is not covered in playlist",
        ),
      );
    }

    const finalResults = picked.map((r) => ({
      score: r.score,
      link: `https://www.youtube.com/watch?v=${r.payload.videoId}&t=${Math.floor(r.payload.start)}s`,
      payload: {
        title: r.payload.title,
        videoId: r.payload.videoId,
        start: r.payload.start,
        end: r.payload.end,
        text: r.payload.text,
      },
    }));

    return res.status(200).json(
      new ApiResponse(
        200,
        {
          covered: true,
          answer,
          results: finalResults,
        },
        "Searched from playlist successfully.",
      ),
    );
  } catch (error) {
    console.log("Error while searching in controller: ", error);
    if (error instanceof ApiError) throw error;
    throw new ApiError(500, "Error while searching in playlist");
  }
};
