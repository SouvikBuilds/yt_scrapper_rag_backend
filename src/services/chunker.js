export const makeChunks = (videoId, segments, chunkDuration = 20) => {
  const chunks = [];
  let currentChunk = [];
  let chunkStart = null;
  let windowEnd = null;

  for (const seg of segments) {
    if (currentChunk.length === 0) {
      chunkStart = seg.start;
      windowEnd = chunkStart + chunkDuration;
      currentChunk.push(seg);
      continue;
    }

    // check if segement fits within the 20 sec window
    if (seg.start < windowEnd) {
      currentChunk.push(seg);
    } else {
      const lastChunk = currentChunk[currentChunk.length - 1];
      chunks.push({
        videoId: videoId,
        start: chunkStart,
        end: lastChunk.end,
        text: currentChunk.map((s) => s.text).join(" "),
      });

      const OVERLAP = 5;
      const overlapStart = lastChunk.end - OVERLAP;

      const kept = currentChunk.filter((s) => s.start >= overlapStart);

      currentChunk = [...kept, seg];
      chunkStart = currentChunk[0].start;
      windowEnd = chunkStart + chunkDuration;
    }
  }

  if (currentChunk.length > 0) {
    const lastChunk = currentChunk[currentChunk.length - 1];
    chunks.push({
      videoId: videoId,
      start: chunkStart,
      end: lastChunk.end,
      text: currentChunk.map((s) => s.text).join(" "),
    });
  }

  return chunks;
};
