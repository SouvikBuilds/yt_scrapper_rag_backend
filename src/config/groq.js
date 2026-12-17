import { Groq } from "groq-sdk";

import config from "./envConfig.js";
const GROQ_API_KEY = config.GROQ_API_KEY;

const groqClient = new Groq({
  apiKey: GROQ_API_KEY,
});

export default groqClient;
