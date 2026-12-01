/* iTunes 试听（内置 · 合法）
 *
 * 数据源：Apple 的 iTunes Search API（公开、无需 key、无需登录）
 * 只有 30 秒 preview 片段 —— 这是 Apple 自己公开供预览用的资源，
 * 不是"取整曲"，所以它可以随应用分发。
 *
 * 搜索→拿 previewUrl；播放时用 lookup 按 trackId 再取一次（Track 结构里不带 URL）。
 */
XPlayerPlugins.define({
  id: "itunes",

  create: function (ctx) {
    function country() {
      return String((ctx.config && ctx.config.country) || "us").toLowerCase();
    }

    /** 100x100bb → 300x300bb：同一个封面换更大的尺寸 */
    function bigArt(url) {
      return String(url || "").replace(/\/\d+x\d+bb\./, "/300x300bb.");
    }

    function toTrack(r) {
      return {
        sourceId: String(r.trackId),
        title: r.trackName || r.collectionName || "",
        artist: r.artistName || "",
        album: r.collectionName || "",
        durationMs: Number(r.trackTimeMillis) || 0,
        coverUrl: bigArt(r.artworkUrl100 || r.artworkUrl60 || ""),
        quality: "preview",
        previewOnly: true
      };
    }

    return {
      async search(q, opts) {
        var limit = Math.min(Number(opts && opts.limit) || 25, 50);
        var url = "https://itunes.apple.com/search?term=" + encodeURIComponent(q) +
          "&media=music&entity=song&limit=" + limit + "&country=" + encodeURIComponent(country());
        var d = await ctx.json(url);
        var results = (d && d.results) || [];
        return results.filter(function (r) { return r && r.previewUrl; }).map(toTrack);
      },

      async resolve(track) {
        var id = track && track.sourceId;
        if (!id) throw new Error("缺少 sourceId");
        var url = "https://itunes.apple.com/lookup?id=" + encodeURIComponent(id) +
          "&country=" + encodeURIComponent(country());
        var d = await ctx.json(url);
        var hit = (d && d.results && d.results[0]) || null;
        if (!hit || !hit.previewUrl) {
          throw new Error("这条没有试听片段（可能换了商店地区）");
        }
        return { url: hit.previewUrl, mime: "audio/mp4", expiresInMs: 60 * 60 * 1000 };
      },

      cover(track) {
        return (track && track.coverUrl) || "";
      }
    };
  }
});
