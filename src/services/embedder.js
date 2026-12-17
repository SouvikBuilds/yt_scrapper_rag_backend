import embeddingModel from "../config/transFormerConfig.js";

export const embedText = async (text) => {
  try {
    const embeddingResponse = await embeddingModel(text, {
      pooling: "mean",
      normalize: true,
    });

    return Array.from(embeddingResponse.data);
  } catch (error) {
    console.log("Error while embedding text: ", error);
    throw error;
  }
};
