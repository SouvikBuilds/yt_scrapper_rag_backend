import groqClient from "../config/groq.js";

const MODEL = "openai/gpt-oss-20b";

const ask = (prompt, response_format) =>
  groqClient.chat.completions.create({
    model: MODEL,
    messages: [{ role: "user", content: prompt }],
    response_format,
    reasoning_effort: "low",
    temperature: 0,
  });

// Pull the JSON object out of a reply, tolerating stray text around it.
const parseObject = (text) => {
  const start = text?.indexOf("{") ?? -1;
  const end = text?.lastIndexOf("}") ?? -1;
  if (start === -1 || end < start) throw new Error("No JSON object in reply");
  return JSON.parse(text.slice(start, end + 1));
};

/**
 * Ask the model for a JSON object matching `schema`.
 *
 * Strict json_schema mode makes Groq constrain decoding to the schema, so the
 * reply is always valid JSON. Plain json_object mode only validates after the
 * fact, and gpt-oss (a reasoning model) sometimes returns an empty answer,
 * which Groq rejects with json_validate_failed. If strict mode still fails,
 * ask once more as plain text and parse the object out of it.
 *
 * Throws if both attempts fail: callers decide what to fall back to.
 */
export const askJson = async (prompt, name, schema) => {
  try {
    const completion = await ask(prompt, {
      type: "json_schema",
      json_schema: { name, strict: true, schema },
    });
    return parseObject(completion.choices[0].message.content);
  } catch (error) {
    console.log(`${name}: strict JSON failed, retrying as text:`, error.message);
  }

  const completion = await ask(prompt, undefined);
  return parseObject(completion.choices[0].message.content);
};
