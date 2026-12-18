import qdrantClient from "../config/qdrant.js";
import { v5 } from "uuid";
import config from "../config/envConfig.js";
import { embedText } from "./embedder.js";

const embeddingSize = 384;
export const collectionName = "yt_chunks";
const NAMESPACE = config.NAMESPACE;

export const ensureCollection = async () => {
  try {
    let collection = null;
    if ((await qdrantClient.collectionExists(collectionName)).exists === true) {
      console.log(
        `Collection with this name ${collectionName} already exists.`,
      );
    } else {
      collection = await qdrantClient.createCollection(collectionName, {
        vectors: {
          size: embeddingSize,
          distance: "Cosine",
        },
      });
    }

    // Run on existing collections too, so ones created before an index was
    // added get it. Creating an index that already exists is a no-op.
    for (const field_name of ["playlistId", "videoId"]) {
      await qdrantClient.createPayloadIndex(collectionName, {
        field_name,
        field_schema: "keyword",
        wait: true,
      });
    }

    return collection;
  } catch (error) {
    console.log("Error while creating collection: ", error);
    throw error;
  }
};

// True if Qdrant already holds chunks for this video in this playlist, so the
// ingest can skip transcribing it again (Groq's audio quota is the bottleneck).
export const hasVideo = async (playlistId, videoId) => {
  const { count } = await qdrantClient.count(collectionName, {
    exact: false,
    filter: {
      must: [
        { key: "playlistId", match: { value: playlistId } },
        { key: "videoId", match: { value: videoId } },
      ],
    },
  });
  return count > 0;
};

export const saveChunks = async (chunks, meta) => {
  try {
    const { playlistId, title } = meta;
    const points = [];

    for await (const chunk of chunks) {
      const point = {
        // playlistId is part of the ID: a video in two playlists gets its own
        // points in each, instead of one playlist's ingest overwriting the other's.
        id: v5(`${playlistId}_${chunk.videoId}_${chunk.start}`, NAMESPACE),
        vector: await embedText(chunk.text),
        payload: {
          playlistId,
          videoId: chunk.videoId,
          title,
          start: chunk.start,
          end: chunk.end,
          text: chunk.text,
        },
      };

      points.push(point);
    }

    // Drop this video's old chunks first. Chunk IDs come from start times, so a
    // re-transcribed video (new model, new timings) would otherwise leave its
    // old chunks behind next to the new ones.
    const videoIds = [...new Set(chunks.map((c) => c.videoId))];
    if (videoIds.length) await qdrantClient.delete(collectionName, {
      wait: true,
      filter: {
        must: [
          { key: "playlistId", match: { value: playlistId } },
          { key: "videoId", match: { any: videoIds } },
        ],
      },
    });

    await qdrantClient.upsert(collectionName, {
      wait: true,
      points,
    });

    return points.length;
  } catch (error) {
    console.log("Error while saving chunks: ", error);
    throw error;
  }
};

export const searchChunks = async (queryVector, playlistId, limit = 20) => {
  try {
    const searchResult = await qdrantClient.query(collectionName, {
      query: queryVector,
      limit: limit,
      with_payload: true,
      filter: {
        must: [
          {
            key: "playlistId",
            match: {
              value: playlistId,
            },
          },
        ],
      },
    });

    // console.log("Search Result: ", searchResult);
    return searchResult.points;
  } catch (error) {
    console.log("Error while searching chunks: ", error);
    throw error;
  }
};
