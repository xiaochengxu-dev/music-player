/* iTunes 试听（内置 · 合法）
 *
 * 数据源：Apple 的 iTunes Search API（公开、无需 key、无需登录）
 * 只有 30 秒 preview 片段 —— 这是 Apple 自己公开供预览用的资源，
 * 不是"取整曲"，所以它可以随应用分发。
 *
 * 搜索一次并行查三类：歌曲 / 专辑 / 艺术家（搜索页按类型分组用）；
 * 专辑、艺术家详情用 lookup 再取（Track 结构里不带 URL）。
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

    function yearOf(date) {
      var y = parseInt(String(date || "").slice(0, 4), 10);
      return isFinite(y) ? y : 0;
    }

    function toTrack(r) {
      return {
        sourceId: String(r.trackId),
        title: r.trackName || r.collectionName || "",
        artist: r.artistName || "",
        album: r.collectionName || "",
        albumId: r.collectionId != null ? String(r.collectionId) : "",
        artistId: r.artistId != null ? String(r.artistId) : "",
        albumArtist: r.artistName || "",
        trackNo: Number(r.trackNumber) || 0,
        discNo: Number(r.discNumber) || 1,
        year: yearOf(r.releaseDate),
        durationMs: Number(r.trackTimeMillis) || 0,
        coverUrl: bigArt(r.artworkUrl100 || r.artworkUrl60 || ""),
        quality: "preview",
        previewOnly: true
      };
    }

    function toAlbum(r) {
      return {
        id: String(r.collectionId),
        title: r.collectionName || "",
        artist: r.artistName || "",
        year: yearOf(r.releaseDate),
        trackCount: Number(r.trackCount) || 0,
        coverUrl: bigArt(r.artworkUrl100 || r.artworkUrl60 || "")
      };
    }

    function toArtist(r) {
      return {
        id: String(r.artistId),
        name: r.artistName || "",
        albumCount: 0,
        trackCount: 0,
        coverUrl: ""
      };
    }

    function searchUrl(term, entity, limit) {
      return "https://itunes.apple.com/search?term=" + encodeURIComponent(term) +
        "&media=music&entity=" + entity + "&limit=" + limit +
        "&country=" + encodeURIComponent(country());
    }

    function lookupUrl(id, entity, limit) {
      return "https://itunes.apple.com/lookup?id=" + encodeURIComponent(id) +
        "&entity=" + entity + "&limit=" + (limit || 50) +
        "&country=" + encodeURIComponent(country());
    }

    function safeList(promise) {
      return Promise.resolve(promise).then(function (d) {
        return (d && d.results) || [];
      }, function () {
        return [];
      });
    }

    function tracksOf(results) {
      return (results || [])
        .filter(function (r) { return r && r.wrapperType === "track" && r.previewUrl; })
        .map(toTrack);
    }

    return {
      async search(q, opts) {
        var limit = Math.min(Number(opts && opts.limit) || 25, 50);
        var albumLimit = Math.min(limit, 12);
        var artistLimit = Math.min(limit, 6);
        var groups = await Promise.all([
          safeList(ctx.json(searchUrl(q, "song", limit))),
          safeList(ctx.json(searchUrl(q, "album", albumLimit))),
          safeList(ctx.json(searchUrl(q, "musicArtist", artistLimit)))
        ]);
        var songs = groups[0].filter(function (r) { return r && r.previewUrl; }).map(toTrack);
        var albums = groups[1].filter(function (r) { return r && r.collectionId && r.collectionName; }).map(toAlbum);
        var artists = groups[2].filter(function (r) { return r && r.artistId && r.artistName; }).map(toArtist);
        return { tracks: songs, albums: albums, artists: artists };
      },

      async resolve(track) {
        var id = track && track.sourceId;
        if (!id) throw new Error("缺少 sourceId");
        var d = await ctx.json(lookupUrl(id, "song", 1));
        var hit = (d && d.results && d.results[0]) || null;
        if (!hit || !hit.previewUrl) {
          throw new Error("这条没有试听片段（可能换了商店地区）");
        }
        return { url: hit.previewUrl, mime: "audio/mp4", expiresInMs: 60 * 60 * 1000 };
      },

      /* 专辑详情：collectionId → 专辑信息 + 该专辑里带试听的曲目 */
      async getAlbum(rawId) {
        var d = await ctx.json(lookupUrl(rawId, "song", 50));
        var results = (d && d.results) || [];
        var info = null;
        results.forEach(function (r) {
          if (!info && r && r.wrapperType === "collection") info = r;
        });
        var tracks = tracksOf(results);
        return {
          info: info ? {
            title: info.collectionName || "",
            artist: info.artistName || "",
            year: yearOf(info.releaseDate),
            trackCount: Number(info.trackCount) || tracks.length,
            coverUrl: bigArt(info.artworkUrl100 || "")
          } : { title: "专辑", trackCount: tracks.length },
          tracks: tracks
        };
      },

      /* 艺术家详情：artistId → 该艺术家的试听曲目（取 50 条） */
      async getArtist(rawId) {
        var d = await ctx.json(lookupUrl(rawId, "song", 50));
        var results = (d && d.results) || [];
        var info = null;
        results.forEach(function (r) {
          if (!info && r && r.wrapperType === "artist") info = r;
        });
        var tracks = tracksOf(results);
        return {
          info: info ? { name: info.artistName || "", albumCount: 0 } : { name: "艺术家", albumCount: 0 },
          tracks: tracks
        };
      },

      cover(track) {
        return (track && track.coverUrl) || "";
      }
    };
  }
});
