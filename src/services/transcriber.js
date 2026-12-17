import groqClient from "../config/groq.js";
import fs from "fs";
import path from "path";
const model = "whisper-large-v3";

const AUDIO_DIR = path.resolve("data/audio");
const TRANSCRIPT_DIR = path.resolve("data/transcripts");
fs.mkdirSync(TRANSCRIPT_DIR, { recursive: true });
export const transCribeVideoId = async (videoId) => {
  const audioPath = path.join(AUDIO_DIR, `${videoId}.mp3`);
  const transcriptPath = path.join(TRANSCRIPT_DIR, `${videoId}.txt`);

  if (fs.existsSync(transcriptPath)) {
    return JSON.parse(fs.readFileSync(transcriptPath, "utf-8"));
  }
  try {
    const transcription = await groqClient.audio.transcriptions.create({
      file: fs.createReadStream(audioPath),
      model: model,
      response_format: "verbose_json",
      temperature: 0,
      language: "hi",
    });

    // segements array creation
    const segments = transcription.segments.map((s) => ({
      start: s.start,
      end: s.end,
      text: s.text.trim(),
    }));
    fs.writeFileSync(
      transcriptPath,
      JSON.stringify({ videoId, segments }, null, 2),
    );
    return { videoId, segments };
  } catch (error) {
    console.log("Error while transcription: ", error);
    throw error;
  }
};


