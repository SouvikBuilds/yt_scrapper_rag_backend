import groqClient from "../config/groq.js";

export const rewriteQuery = async (query) => {
  const prompt = `A user is searching transcripts of Hindi/Hinglish programming lectures.
Rewrite their search into 3 versions that would match how it is SPOKEN in the lecture:
1. English, with every acronym expanded (e.g. "cors" -> "CORS cross origin resource sharing")
2. Hinglish (Roman script), how an Indian teacher would say it
3. Hindi in Devanagari script, keeping technical words as they are spoken

User search: "${query}"

Reply with JSON only: {"queries": ["...", "...", "..."]}`;

  // Strict json_schema mode makes Groq constrain decoding to this shape, so the
  // reply is always valid JSON. Plain json_object mode only validates after the
  // fact, and gpt-oss (a reasoning model) sometimes returns an empty answer,
  // which Groq rejects with json_validate_failed.
  const schema = {
    type: "object",
    properties: {
      queries: { type: "array", items: { type: "string" } },
    },
    required: ["queries"],
    additionalProperties: false,
  };

  const ask = (response_format) =>
    groqClient.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [{ role: "user", content: prompt }],
      response_format,
      reasoning_effort: "low",
      temperature: 0,
    });

  const toQueries = (text) => {
    // tolerate stray text around the JSON object (used by the fallback)
    const json = text?.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
    const parsed = JSON.parse(json);
    const extra = Array.isArray(parsed.queries) ? parsed.queries : [];
    // always keep the original query too
    return [query, ...extra.filter((q) => typeof q === "string" && q.trim())];
  };

  try {
    const completion = await ask({
      type: "json_schema",
      json_schema: { name: "rewrites", strict: true, schema },
    });
    return toQueries(completion.choices[0].message.content);
  } catch (error) {
    console.log("Query rewrite (strict JSON) failed, retrying as text:", error.message);
  }

  try {
    const completion = await ask(undefined);
    return toQueries(completion.choices[0].message.content);
  } catch (error) {
    console.log("Query rewrite failed, using original only:", error.message);
    return [query];
  }
};
