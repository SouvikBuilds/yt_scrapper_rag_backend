import { QdrantClient } from "@qdrant/js-client-rest";
import config from "./envConfig.js";

const qdrantClient = new QdrantClient({
  url: config.QDRANTURL,
});

export default qdrantClient;
