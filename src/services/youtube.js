import config from "../config/envConfig.js";

export function getPlaylistId(url) {
  return new URL(url).searchParams.get("list");
}

export async function getVideos(playlistId) {
  const videos = [];
  let pageToken = "";
  do {
    const api = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${playlistId}&key=${config.YT_API_KEY}&pageToken=${pageToken}`;
    const data = await (await fetch(api)).json();
    if (data.error) throw new Error(data.error.message);
    for (const item of data.items) {
      const title = item.snippet.title;
      if (title === "Private video" || title === "Deleted video") continue;
      videos.push({ videoId: item.snippet.resourceId.videoId, title });
    }
    pageToken = data.nextPageToken || "";
  } while (pageToken);
  return videos;
}
