import { pipeline } from "@huggingface/transformers";

const model = await pipeline(
  "feature-extraction",
  "Xenova/paraphrase-multilingual-MiniLM-L12-v2",
);

export default model;
