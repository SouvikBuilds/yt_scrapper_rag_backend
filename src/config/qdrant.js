import { QdrantClient } from "@qdrant/js-client-rest";
import config from "./envConfig.js";

// Local Qdrant (Docker) needs only the URL; Qdrant Cloud also needs an API key.
const qdrantClient = new QdrantClient({
  url: config.QDRANTURL,
  ...(config.QDRANT_API_KEY && { apiKey: config.QDRANT_API_KEY }),
});

export default qdrantClient;
