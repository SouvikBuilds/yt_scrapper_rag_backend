import dotenv from "dotenv";
dotenv.config();

const config = {
  YT_API_KEY: process.env.YT_API_KEY,
  PORT: process.env.PORT,
  ORIGIN: process.env.ORIGIN,
  GROQ_API_KEY: process.env.GROQ_API_KEY,
  QDRANTURL: process.env.QDRANTURL,
  QDRANT_API_KEY: process.env.QDRANT_API_KEY,
  NAMESPACE: process.env.NAMESPACE,
};

export default config;
