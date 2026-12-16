/* Subsonic / OpenSubsonic 音源（内置，合法）
 *
 * 用途：连接**你自己的** Subsonic 兼容服务器（Navidrome / Airsonic / Songloft / Gonic…），
 * 播放你库里已有的音乐。不需要任何第三方平台接口。
 *
 * 认证：v1 用 Legacy Auth（`p=` 明文密码），因为浏览器里没有 MD5 原语；
 * 服务端必须能通过 https 访问，密码随请求走 TLS。
 * 后续可换 token/salt（需要内置一份 MD5），接口不用改。
 */
XPlayerPlugins.define({
  id: "subsonic",

  create: function (ctx) {
    function fail(code, msg) {
      var e = new Error(msg || code);
      e.code = code;
      return e;
    }

    function baseUrl(cfg) {
      var c = cfg || ctx.config || {};
      var b = String(c.baseUrl || "").trim().replace(/\/+$/, "");
      if (!b) throw fail("ENOTCONFIGURED", "还没填服务器地址");
      if (!/\/rest$/i.test(b)) b += "/rest";
      return b;
    }

    function query(cfg) {
      var c = cfg || ctx.config || {};
      return "u=" + encodeURIComponent(c.user || "") +
        "&p=" + encodeURIComponent(c.password || "") +
        "&v=1.16.1&c=XPlayer&f=json";
    }

    function api(path, params, cfg) {
      return baseUrl(cfg) + "/" + path + "?" + query(cfg) + (params ? "&" + params : "");
    }

    function unwrap(data) {
      var r = data && data["subsonic-response"];
      if (!r) throw fail("EBADJSON", "不是 Subsonic 响应（检查地址是否少了 /rest）");
      if (String(r.status) !== "ok") {
        var m = r.error ? (r.error.message || ("code " + r.error.code)) : "服务器返回失败";
        throw fail("EREMOTE", m);
      }
      return r;
    }

    function toTrack(s) {
      return {
        sourceId: String(s.id),
        title: s.title || "",
        artist: s.artist || "",
        album: s.album || "",
        albumId: s.albumId != null ? String(s.albumId) : "",
        artistId: s.artistId != null ? String(s.artistId) : "",
        albumArtist: s.albumArtist || s.artist || "",
        trackNo: Number(s.track) || 0,
        discNo: Number(s.discNumber) || 1,
        year: Number(s.year) || 0,
        durationMs: Math.round((Number(s.duration) || 0) * 1000),
        coverUrl: s.coverArt ? api("getCoverArt.view", "id=" + encodeURIComponent(s.coverArt) + "&size=300") : "",
        quality: s.suffix ? String(s.suffix).toUpperCase() : ""
      };
    }

    return {
      async search(q, opts) {
        var limit = Math.min(Number(opts && opts.limit) || 30, 100);
        var data = await ctx.json(api("search3.view",
          "query=" + encodeURIComponent(q) +
          "&songCount=" + limit + "&songOffset=0&albumCount=20&artistCount=10"));
        var res = unwrap(data);
        var r3 = res.searchResult3 || {};
        var arr = function (v) { return v ? (Array.isArray(v) ? v : [v]) : []; };

        // Subsonic 没有"歌单搜索"，用 getPlaylists 按名字过滤（个人库通常不多）
        var playlists = [];
        try {
          var pd = await ctx.json(api("getPlaylists.view", ""));
          var pr = unwrap(pd);
          var all = arr(pr.playlists && pr.playlists.playlist);
          var needle = String(q).toLowerCase();
          playlists = all.filter(function (p) {
            return String(p.name || "").toLowerCase().indexOf(needle) !== -1;
          }).slice(0, 10);
        } catch (e) { playlists = []; }

        return {
          tracks: arr(r3.song).map(toTrack),
          albums: arr(r3.album).map(function (a) {
            return {
              id: String(a.id), title: a.name || "", artist: a.artist || "",
              year: Number(a.year) || 0, trackCount: Number(a.songCount) || 0,
              coverUrl: a.coverArt
                ? api("getCoverArt.view", "id=" + encodeURIComponent(a.coverArt) + "&size=300")
                : ""
            };
          }),
          artists: arr(r3.artist).map(function (a) {
            return {
              id: String(a.id), name: a.name || "",
              albumCount: Number(a.albumCount) || 0,
              coverUrl: a.artistImageUrl || ""
            };
          }),
          playlists: playlists.map(function (p) {
            return { id: String(p.id), name: p.name || "", trackCount: Number(p.songCount) || 0, coverUrl: "" };
          })
        };
      },

      async resolve(track) {
        var url = api("stream.view", "id=" + encodeURIComponent(track.sourceId));
        return { url: url, mime: "" };
      },

      async lyric(track) {
        try {
          var data = await ctx.json(api("getLyrics.view",
            "artist=" + encodeURIComponent(track.artist || "") +
            "&title=" + encodeURIComponent(track.title || "")));
          var res = unwrap(data);
          var lyr = res.lyrics && res.lyrics.lyrics;
          return lyr ? { lrc: String(lyr) } : null;
        } catch (e) {
          return null;
        }
      },

      cover(track) {
        return track.coverUrl || "";
      },

      /* ---------------- 浏览：专辑 / 艺术家 / 歌单 ---------------- */

      async listAlbums(opts) {
        var size = Math.min(Number(opts && opts.limit) || 60, 100);
        var offset = Number(opts && opts.offset) || 0;
        var d = await ctx.json(api("getAlbumList2.view",
          "type=alphabeticalByName&size=" + size + "&offset=" + offset));
        var r = unwrap(d);
        var list = (r.albumList2 && r.albumList2.album) || [];
        list = Array.isArray(list) ? list : [list];
        return list.map(function (a) {
          return {
            id: String(a.id),
            title: a.name || "",
            artist: a.artist || "",
            year: Number(a.year) || 0,
            trackCount: Number(a.songCount) || 0,
            durationMs: Math.round((Number(a.duration) || 0) * 1000),
            coverUrl: a.coverArt
              ? api("getCoverArt.view", "id=" + encodeURIComponent(a.coverArt) + "&size=300")
              : ""
          };
        });
      },

      async getAlbum(rawId) {
        var d = await ctx.json(api("getAlbum.view", "id=" + encodeURIComponent(rawId)));
        var r = unwrap(d);
        var al = r.album || {};
        var songs = al.song ? (Array.isArray(al.song) ? al.song : [al.song]) : [];
        return {
          info: {
            title: al.name || "",
            artist: al.artist || "",
            year: Number(al.year) || 0,
            coverUrl: al.coverArt
              ? api("getCoverArt.view", "id=" + encodeURIComponent(al.coverArt) + "&size=300")
              : ""
          },
          tracks: songs.map(toTrack)
        };
      },

      async listArtists() {
        var d = await ctx.json(api("getArtists.view", ""));
        var r = unwrap(d);
        var idx = (r.artists && r.artists.index) || [];
        idx = Array.isArray(idx) ? idx : [idx];
        var out = [];
        idx.forEach(function (g) {
          var arr = g && g.artist ? (Array.isArray(g.artist) ? g.artist : [g.artist]) : [];
          arr.forEach(function (a) {
            out.push({
              id: String(a.id),
              name: a.name || "",
              albumCount: Number(a.albumCount) || 0,
              coverUrl: a.artistImageUrl || ""
            });
          });
        });
        return out;
      },

      async getArtist(rawId) {
        var d = await ctx.json(api("getArtist.view", "id=" + encodeURIComponent(rawId)));
        var r = unwrap(d);
        var ar = r.artist || {};
        var top = [];
        try {
          var td = await ctx.json(api("getTopSongs.view",
            "artist=" + encodeURIComponent(ar.name || "") + "&count=20"));
          var rt = unwrap(td);
          top = (rt.topSongs && rt.topSongs.song) || [];
          top = Array.isArray(top) ? top : [top];
        } catch (e) { top = []; }
        return {
          info: { name: ar.name || "", albumCount: Number(ar.albumCount) || 0 },
          tracks: top.map(toTrack)
        };
      },

      async listPlaylists() {
        var d = await ctx.json(api("getPlaylists.view", ""));
        var r = unwrap(d);
        var ps = (r.playlists && r.playlists.playlist) || [];
        ps = Array.isArray(ps) ? ps : [ps];
        return ps.map(function (p) {
          return {
            id: String(p.id),
            name: p.name || "",
            trackCount: Number(p.songCount) || 0,
            coverUrl: ""
          };
        });
      },

      async getPlaylist(rawId) {
        var d = await ctx.json(api("getPlaylist.view", "id=" + encodeURIComponent(rawId)));
        var r = unwrap(d);
        var pl = r.playlist || {};
        var en = pl.entry ? (Array.isArray(pl.entry) ? pl.entry : [pl.entry]) : [];
        return {
          info: { name: pl.name || "" },
          tracks: en.map(toTrack)
        };
      }
    };
  },

  /** 设置页「测试」：ping 一下，顺便告诉用户服务器名与版本。 */
  async test(cfg, ctx) {
    try {
      var b = String(cfg.baseUrl || "").trim().replace(/\/+$/, "");
      if (!b) return { ok: false, message: "还没填服务器地址" };
      if (!/\/rest$/i.test(b)) b += "/rest";
      var url = b + "/ping.view?u=" + encodeURIComponent(cfg.user || "") +
        "&p=" + encodeURIComponent(cfg.password || "") + "&v=1.16.1&c=XPlayer&f=json";
      var data = (ctx && typeof ctx.json === "function") ? await ctx.json(url) : await ctxJson(url);
      var r = data && data["subsonic-response"];
      if (!r) return { ok: false, message: "响应不像 Subsonic（地址可能少了 /rest）" };
      if (String(r.status) !== "ok") {
        return { ok: false, message: (r.error && r.error.message) || "认证失败" };
      }
      var v = r.version ? " v" + r.version : "";
      var t = r.type ? " " + r.type : "";
      return { ok: true, message: "连上了" + t + v };
    } catch (e) {
      return { ok: false, message: (e && e.message) || String(e) };
    }
  }
});

/* test() 没有 ctx 可用（插件可能还没加载完），这里直连宿主。
 * 注意：这条路径也在页面主世界，属于同一个信任边界。 */
function ctxJson(url) {
  var host = window.XPlayerHost;
  if (host && host.has && host.has("net.fetch")) {
    return host.call("net.fetch", { url: url, timeoutMs: 10000 }).then(function (r) {
      try { return JSON.parse(r.body); } catch (e) { throw new Error("响应不是 JSON"); }
    });
  }
  return fetch(url).then(function (res) { return res.json(); });
}
