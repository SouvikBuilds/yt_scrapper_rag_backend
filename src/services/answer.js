import groqClient from "../config/groq.js";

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

  const completion = await groqClient.chat.completions.create({
    model: "openai/gpt-oss-20b",
    messages: [{ role: "user", content: prompt }],
    response_format: { type: "json_object" },
    temperature: 0,
  });

  try {
    const parsed = JSON.parse(completion.choices[0].message.content);
    const relevant = Array.isArray(parsed.relevant) ? parsed.relevant : [];
    return {
      picked: relevant
        .filter((n) => n >= 1 && n <= chunks.length)
        .map((n) => chunks[n - 1]),
      answer: parsed.answer || "",
    };
  } catch {
    return { picked: [], answer: "" };
  }
};
