import groqClient from "../config/groq.js";

export const rewriteQuery = async (query) => {
  const prompt = `A user is searching transcripts of Hindi/Hinglish programming lectures.
Rewrite their search into 3 versions that would match how it is SPOKEN in the lecture:
1. English, with every acronym expanded (e.g. "cors" -> "CORS cross origin resource sharing")
2. Hinglish (Roman script), how an Indian teacher would say it
3. Hindi in Devanagari script, keeping technical words as they are spoken

User search: "${query}"

Reply with JSON only: {"queries": ["...", "...", "..."]}`;

  try {
    const completion = await groqClient.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      temperature: 0,
    });
    const parsed = JSON.parse(completion.choices[0].message.content);
    const extra = Array.isArray(parsed.queries) ? parsed.queries : [];
    // always keep the original query too
    return [query, ...extra.filter((q) => typeof q === "string" && q.trim())];
  } catch (error) {
    console.log("Query rewrite failed, using original only:", error.message);
    return [query];
  }
};
