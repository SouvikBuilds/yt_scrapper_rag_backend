import { askJson } from "./groqJson.js";

const schema = {
  type: "object",
  properties: {
    relevant: { type: "array", items: { type: "integer" } },
    answer: { type: "string" },
  },
  required: ["relevant", "answer"],
  additionalProperties: false,
};

export const judgeChunks = async (query, chunks) => {
  const numbered = chunks
    .map((c, i) => `[${i + 1}] (${c.payload.title})\n${c.payload.text}`)
    .join("\n\n");

  const prompt = `User's question: "${query}"

Below are transcript chunks (Hindi/Hinglish) from a lecture playlist.
Pick ONLY the chunks that actually explain or teach the topic of the question.
Ignore chunks that just mention a word, or are intros/outros like "next video mein dekhenge".

${numbered}

Reply with JSON only:
{"relevant": [chunk numbers], "answer": "2-3 line answer in simple Hinglish, using only these chunks"}
If none are relevant: {"relevant": [], "answer": ""}`;

  try {
    const parsed = await askJson(prompt, "judgement", schema);
    const relevant = Array.isArray(parsed.relevant) ? parsed.relevant : [];
    return {
      picked: [...new Set(relevant)]
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= chunks.length)
        .map((n) => chunks[n - 1]),
      answer: typeof parsed.answer === "string" ? parsed.answer : "",
    };
  } catch (error) {
    // The judge is a filter on top of vector search, not the search itself:
    // if Groq fails, show the vector hits unfiltered rather than an error or
    // a false "not covered".
    console.log("Judging chunks failed, returning search hits as-is:", error.message);
    return { picked: chunks, answer: "" };
  }
};
