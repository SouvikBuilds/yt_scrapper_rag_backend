import qdrantClient from "../config/qdrant.js";
import { v5 } from "uuid";
import config from "../config/envConfig.js";
import { embedText } from "./embedder.js";

const embeddingSize = 384;
export const collectionName = "yt_chunks";
const NAMESPACE = config.NAMESPACE;

export const ensureCollection = async () => {
  try {
    if ((await qdrantClient.collectionExists(collectionName)).exists === true) {
      console.log(
        `Collection with this name ${collectionName} already exists.`,
      );
      return null;
    }

    const collection = await qdrantClient.createCollection(collectionName, {
      vectors: {
        size: embeddingSize,
        distance: "Cosine",
      },
    });

    await qdrantClient.createPayloadIndex(collectionName, {
      field_name: "playlistId",
      field_schema: "keyword",
    });

    return collection;
  } catch (error) {
    console.log("Error while creating collection: ", error);
    throw error;
  }
};

export const saveChunks = async (chunks, meta) => {
  try {
    const { playlistId, title } = meta;
    const points = [];

    for await (const chunk of chunks) {
      const point = {
        id: v5(chunk.videoId + "_" + chunk.start, NAMESPACE),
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
